// One pull request check and one weekly report. Used by the Action and by the hosted GitHub App.
import { parseChange, parseDiff, parseNotes, splitDoc, checkDrift, DEFAULTS } from './engine.mjs';
import { makeReader } from './web.mjs';

export const DEFAULT_DOCS = ['README.md', 'docs/**/*.{md,mdx}', 'doc/**/*.{md,mdx}', 'documentation/**/*.{md,mdx}', 'help/**/*.{md,mdx}', 'content/**/*.{md,mdx}'];
export const MARKER = '<!-- docs-drift-guard -->';
export const LABEL = 'docs-drift';
export const SITE = 'https://kb-drift.decisionmodels.io';

export function globRe(g) {
  let out = '', depth = 0;
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') { if (g[i + 2] === '/') { out += '(?:.*/)?'; i += 2; } else { out += '.*'; i++; } }
    else if (c === '*') out += '[^/]*'; else if (c === '?') out += '[^/]';
    else if (c === '{') { out += '(?:'; depth++; } else if (c === '}' && depth) { out += ')'; depth--; } else if (c === ',' && depth) out += '|';
    else out += c.replace(/[.+^$()|[\]\\{}]/g, '\\$&');
  }
  return new RegExp(`^${out}${depth ? ')'.repeat(depth) : ''}$`, 'i');
}
export const matcher = (globs) => { const res = globs.map(globRe); return (p) => res.some((r) => r.test(p)); };

/** Reads the flat settings of .github/docs-drift.yml: scalars, [a, b] lists and "- item" lists. */
export function parseConfig(yml) {
  const c = {}; let key = null;
  const val = (s) => s.trim().replace(/\s+#.*$/, '').replace(/^(["'])(.*)\1$/, '$2');
  for (const line of String(yml || '').split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(line)) continue;
    const item = line.match(/^\s*-\s+(.*)$/);
    if (item && key) { if (!Array.isArray(c[key])) c[key] = []; c[key].push(val(item[1])); continue; }
    const kv = line.match(/^([a-z_-]+)\s*:\s*(.*)$/i);
    if (kv) { key = kv[1].toLowerCase().replace(/_/g, '-'); const v = val(kv[2]); c[key] = /^\[.*\]$/.test(v) ? v.slice(1, -1).split(',').map(val).filter(Boolean) : v; }
  }
  const list = (v) => (Array.isArray(v) ? v : v ? String(v).split(/[\n]+/).map((x) => x.trim()).filter(Boolean) : []);
  const t = Number(c.threshold);
  return { docs: list(c.docs), docsUrls: list(c['docs-urls']), ignore: list(c.ignore), threshold: t > 0 && t < 1 ? t : undefined };
}

export async function loadUnits({ gh, o, ref, config, maxPages, reader, cache }) {
  const docs = config.docs.length ? config.docs : config.docsUrls.length ? [] : DEFAULT_DOCS;
  const units = []; let pages = 0, skipped = 0; const failed = [];
  if (docs.length) {
    const is = matcher(docs), ig = matcher(config.ignore);
    const hits = (await gh.tree(o, ref)).files.filter((f) => is(f.path) && !ig(f.path) && !/(^|\/)(node_modules|vendor)\/|(^|\/)CHANGELOG/i.test(f.path) && f.size < 5e5);
    const take = hits.slice(0, maxPages); skipped += hits.length - take.length;
    const files = await gh.files(o, ref, take.map((f) => f.path));
    pages += files.length;
    for (const f of files) units.push(...splitDoc(f.text, f.path));
  }
  if (config.docsUrls.length && pages < maxPages) {
    const urls = await reader.expand(config.docsUrls, maxPages - pages);
    let next = 0;
    const got = new Array(urls.length);
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (next < urls.length) {
        const i = next++; const url = urls[i];
        try { let p = cache?.get(url); if (!p) { p = await reader.page(url); cache?.set(url, p); } got[i] = splitDoc(p.text, url).map((u) => ({ ...u, title: u.title || p.title, line: 0 })); pages++; }
        catch (e) { failed.push({ url, why: e.message }); }
      }
    }));
    units.push(...got.flat().filter(Boolean));
  }
  return { units, pages, skipped, failed, isDoc: matcher([...docs, '**/CHANGELOG*', '**/*.{md,mdx}']) };
}

const stripBody = (b) => (b || '').replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*[-*]\s+\[[ xX]\].*$/gm, '').replace(/```[\s\S]*?```/g, '').replace(/https?:\/\/\S+/g, '');
const prNotes = (pr) => parseNotes(`${pr.title}\n\n${stripBody(pr.body)}`).filter((c) => c.text.length > 8).slice(0, 15);

export async function checkPullRequest({ gh, o, number, client, config, maxPages = 100, reader = makeReader(), cache, parallel }) {
  const pr = await gh.pull(o, number);
  const docs = await loadUnits({ gh, o, ref: pr.head.sha, config, maxPages, reader, cache }).catch(async (e) => {
    // Pull request from a fork: the head commit is also reachable through the base repository's pull ref.
    if (pr.head.repo?.full_name === pr.base.repo.full_name) throw e;
    return loadUnits({ gh, o, ref: `refs/pull/${number}/head`, config, maxPages, reader, cache });
  });
  const changes = [...prNotes(pr), ...parseDiff(await gh.pullDiff(o, number), { ignore: (f) => docs.isDoc(f) })];
  const codeChanges = changes.filter((c) => c.kind === 'diff').length;
  const result = codeChanges ? await checkDrift({ units: docs.units, changes, client, threshold: config.threshold || DEFAULTS.threshold, parallel })
    : { findings: [], checked: [], stats: { sentences: docs.units.length, checked: 0, changes: 0, changesUsed: 0, dropped: 0 } };
  return { ...result, pages: docs.pages, skipped: docs.skipped, failed: docs.failed, sha: pr.head.sha, number, onlyDocs: !codeChanges };
}

export async function weekly({ gh, o, branch, client, config, days = 7, maxPages = 500, reader = makeReader(), cache, parallel, now = Date.now() }) {
  const since = new Date(now - days * 864e5).toISOString();
  const docs = await loadUnits({ gh, o, ref: branch, config, maxPages, reader, cache });
  const prs = await gh.mergedSince(o, branch, since);
  const changes = []; const src = [];
  const put = (list, from) => { for (const c of list) { changes.push(c); src.push(from); } };
  for (const rel of (await gh.releases(o).catch(() => [])).filter((x) => !x.draft && x.published_at >= since)) put(parseNotes(stripBody(rel.body)).slice(0, 60), { name: rel.name || rel.tag_name, url: rel.html_url });
  for (const pr of prs.slice(0, 60)) {
    const from = { name: `#${pr.number}`, url: pr.html_url };
    const diff = parseDiff(await gh.pullDiff(o, pr.number), { ignore: (f) => docs.isDoc(f) });
    if (diff.length) { put(prNotes(pr), from); put(diff.slice(0, 80), from); }
  }
  const result = await checkDrift({ units: docs.units, changes, client, threshold: config.threshold || DEFAULTS.threshold, maxSentences: 600, maxChanges: 3000, parallel });
  for (const f of result.findings) if (f.change) f.source = src[f.change.index];
  return { ...result, pages: docs.pages, skipped: docs.skipped, failed: docs.failed, prs: prs.length, since, sha: branch };
}

// ---------- Markdown ----------
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/@(?=\w)/g, '@\u200b').replace(/([\\`*_~[\]#|!])/g, '\\$1').replace(/(https?):\/\//g, '$1:\u200b//').replace(/\s+/g, ' ').trim();
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const pct = (p) => `${Math.min(99, Math.round(p * 100))} %`;
export function reason(c) {
  if (!c) return '';
  if (c.before && c.after) return `${esc(cut(c.before, 160))} → ${esc(cut(c.after, 160))}`;
  if (c.before) return `removed: ${esc(cut(c.before, 220))}`;
  return esc(cut(c.after || c.text, 240));
}
export function renderFindings(o, r, max = 20) {
  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
  const out = r.findings.slice(0, max).map((f) => {
    const where = /^https?:/.test(f.path) ? `[${esc(f.title || f.path)}](${encodeURI(f.path).replace(/[()]/g, '')})` : `[${esc(f.path)}:${f.line}](https://github.com/${o.owner}/${o.repo}/blob/${encodeURIComponent(r.sha)}/${enc(f.path)}?plain=1#L${f.line})`;
    return `**${where}** · ${f.status} · ${pct(f.drift)}\n> ${esc(f.text)}\n\n${f.change ? `Conflicts with${f.change.file ? ` ${esc(f.change.file)}` : ''}${f.source ? ` ([${esc(f.source.name)}](${f.source.url}))` : ''}: ${reason(f.change)}\n` : ''}`;
  });
  if (r.findings.length > max) out.push(`…and ${r.findings.length - max} more.`);
  return out.join('\n---\n');
}
const foot = (r) => `\n<sub>Checked ${r.stats.checked} passages on ${r.pages} pages.${r.skipped ? ` ${r.skipped} pages were over the page limit.` : ''}${r.stats.dropped ? ` ${r.stats.dropped} loosely related passages were not checked.` : ''}${r.failed?.length ? ` ${r.failed.length} pages could not be read.` : ''} The percentage is the model's drift probability. Please review before you edit. [Docs Drift Guard](${SITE})</sub>`;
export function renderComment(o, r) {
  const n = r.findings.length;
  if (!n) return `${MARKER}\n### Docs drift: all clear\nNo documentation passage conflicts with the current state of this pull request.\n${foot(r)}`;
  return `${MARKER}\n### Docs drift: ${n} ${n === 1 ? 'passage looks' : 'passages look'} out of date\nThis pull request changes something the documentation still describes the old way.\n\n${renderFindings(o, r)}\n${foot(r)}`;
}
export function renderWeekly(o, r) {
  const n = r.findings.length;
  return `Compared the documentation with ${r.prs} merged pull ${r.prs === 1 ? 'request' : 'requests'} and the releases since ${r.since.slice(0, 10)}.\n\n**${n} ${n === 1 ? 'passage looks' : 'passages look'} out of date.**\n\n${renderFindings(o, r, 50)}\n${foot(r)}`;
}
