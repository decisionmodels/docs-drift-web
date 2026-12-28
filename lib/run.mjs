// One pull request check and one weekly report. Used by the Action and by the hosted GitHub App.
import { parseChange, parseDiff, parseNotes, splitDoc, checkDrift, DEFAULTS, isNoise } from './engine.mjs';
import { makeReader } from './web.mjs';

export const DEFAULT_DOCS = ['README.md', 'docs/**/*.{md,mdx}', 'doc/**/*.{md,mdx}', 'documentation/**/*.{md,mdx}', 'help/**/*.{md,mdx}', 'content/**/*.{md,mdx}'];
export const MARKER = '<!-- docs-drift-guard -->', APP_MARKER = '<!-- docs-drift-guard:app -->'; // each product updates only its own comment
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

export class ConfigError extends Error { constructor(m) { super(`.github/docs-drift.yml: ${m}`); this.name = 'ConfigError'; } }
const KEYS = ['docs', 'docs-urls', 'ignore', 'threshold'];
/** Reads the flat settings of .github/docs-drift.yml: scalars, [a, b] lists (also over several lines) and "- item" lists. */
export function parseConfig(yml) {
  const c = {}; let key = null, flow = null;
  // Removes a trailing comment outside quotes.
  const strip = (s) => { let q = ''; for (let i = 0; i < s.length; i++) { const ch = s[i]; if (q) { if (ch === q) q = ''; } else if ((ch === '"' || ch === "'") && /^$|[\s,[]/.test(s[i - 1] || '')) q = ch; else if (ch === '#' && (!i || /\s/.test(s[i - 1]))) return s.slice(0, i).trim(); } return s.trim(); };
  const unquote = (s, n) => { const t = s.trim(); if (/^["']/.test(t)) { if (t.length < 2 || t.at(-1) !== t[0]) throw new ConfigError(`line ${n} has an open quote.`); return t.slice(1, -1); } return t; };
  // Splits "a, b" at commas that are not inside quotes or {braces}.
  const split = (s, n) => {
    const out = []; let cur = '', q = '', depth = 0;
    for (const ch of s) {
      if (q) { if (ch === q) q = ''; } else if ((ch === '"' || ch === "'") && !cur.trim()) q = ch; else if (ch === '{') depth++; else if (ch === '}') depth--;
      if (ch === ',' && !q && depth <= 0) { out.push(cur); cur = ''; } else cur += ch;
    }
    if (q) throw new ConfigError(`line ${n} has an open quote.`);
    return [...out, cur].map((x) => unquote(x, n)).filter(Boolean);
  };
  const lines = String(yml || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = strip(lines[i]), n = i + 1;
    if (!line || line === '---') continue;
    if (flow !== null) { flow += ` ${line}`; if (/\]$/.test(line)) { c[key] = split(flow.slice(1, -1), n); flow = null; } continue; }
    const item = line.match(/^-\s+(.*)$/);
    if (item && key && (c[key] === '' || c[key]?.block)) { if (c[key] === '') { c[key] = []; c[key].block = true; } c[key].push(unquote(item[1], n)); continue; }
    const kv = !/^\s/.test(lines[i]) && line.match(/^([a-z_-]+)\s*:(?:\s+(.*))?$/i);
    if (!kv) throw new ConfigError(`line ${n} could not be read: "${line.slice(0, 80)}".`);
    key = kv[1].toLowerCase().replace(/_/g, '-');
    if (!KEYS.includes(key)) throw new ConfigError(`unknown setting "${kv[1]}" in line ${n}. Known settings: ${KEYS.join(', ')}.`);
    const v = kv[2] || '';
    if (v[0] === '[') { if (/\]$/.test(v)) c[key] = split(v.slice(1, -1), n); else flow = v; }
    else if (/^[|>&*!{]/.test(v)) throw new ConfigError(`line ${n}: please write "${key}" as a list.`);
    else c[key] = unquote(v, n);
  }
  if (flow !== null) throw new ConfigError(`the list under "${key}" is not closed.`);
  const list = (v) => (Array.isArray(v) ? [...v] : v ? [v] : []);
  const t = Number(c.threshold);
  if (c.threshold !== undefined && !(t > 0 && t < 1)) throw new ConfigError('"threshold" must be a number between 0 and 1.');
  return { docs: list(c.docs), docsUrls: list(c['docs-urls']), ignore: list(c.ignore), threshold: c.threshold === undefined ? undefined : t };
}

export async function loadUnits({ gh, o, ref, config, maxPages, reader, cache }) {
  const docs = config.docs.length ? config.docs : config.docsUrls.length ? [] : DEFAULT_DOCS;
  const units = []; let pages = 0, skipped = 0; const failed = [];
  if (docs.length) {
    const is = matcher(docs), ig = matcher(config.ignore);
    const tree = await gh.tree(o, ref);
    if (tree.truncated) failed.push({ url: 'Repository file list', why: 'GitHub returned only a part of it because the repository is very large.' });
    const found = tree.files.filter((f) => is(f.path) && !ig(f.path) && !/(^|\/)(node_modules|vendor)\/|(^|\/)CHANGELOG/i.test(f.path)), hits = found.filter((f) => !(f.size >= 5e5));
    for (const f of found) if (f.size >= 5e5) failed.push({ url: f.path, why: 'The file is larger than 500 KB.' });
    const take = hits.slice(0, maxPages); skipped += hits.length - take.length;
    const files = await gh.files(o, ref, take.map((f) => f.path));
    pages += files.length;
    for (const p of files.failed || []) failed.push({ url: p, why: 'GitHub did not return this file.' });
    for (const f of files) units.push(...splitDoc(f.text, f.path));
  }
  if (config.docsUrls.length) {
    const all = [];
    for (const u of config.docsUrls) { // one broken sitemap must not hide the other pages
      try { all.push(...await reader.expand([u])); }
      catch (e) { failed.push({ url: u, why: e.message }); }
    }
    const uniq = [...new Set(all)], urls = uniq.slice(0, Math.max(0, maxPages - pages)); skipped += uniq.length - urls.length;
    let next = 0;
    const got = new Array(urls.length);
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (next < urls.length) {
        const i = next++; const url = urls[i];
        try { const known = cache?.get(url), p = await reader.page(url, known); if (p !== known) cache?.set(url, p); // every check asks the server for the current page
          got[i] = splitDoc(p.text, url).map((u) => ({ ...u, title: u.title || p.title, line: 0 })); pages++; }
        catch (e) { failed.push({ url, why: e.message }); }
      }
    }));
    units.push(...got.flat().filter(Boolean));
  }
  return { units, pages, skipped, failed, isDoc: matcher([...docs, '**/CHANGELOG*', '**/*.{md,mdx}']) };
}

const stripBody = (b) => (b || '').replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*[-*]\s+\[[ xX]\].*$/gm, '').replace(/```[\s\S]*?```/g, '').replace(/https?:\/\/\S+/g, '');
const prNotes = (pr) => parseNotes(`${pr.title}\n\n${stripBody(pr.body)}`).filter((c) => c.text.length > 8);
const fileList = (l) => `${l.slice(0, 3).join(', ')}${l.length > 3 ? ` and ${l.length - 3} more` : ''}`;

// Everything that was not compared is named in the result. Nothing is left out silently.
const overLimit = (r) => (r.stats.changes > r.stats.changesUsed ? [{ name: `${r.stats.changes - r.stats.changesUsed} of ${r.stats.changes} changes`, why: 'over the limit of one check.' }] : []);

export async function checkPullRequest({ gh, o, number, client, config, maxPages = 100, reader = makeReader(), cache, parallel }) {
  const pr = await gh.pull(o, number);
  const docs = await loadUnits({ gh, o, ref: pr.head.sha, config, maxPages, reader, cache }).catch(async (e) => {
    // Pull request from a fork: the head commit is also reachable through the base repository's pull ref.
    if (pr.head.repo?.full_name === pr.base.repo.full_name) throw e;
    return loadUnits({ gh, o, ref: `refs/pull/${number}/head`, config, maxPages, reader, cache });
  });
  const big = [], changes = [...prNotes(pr), ...parseDiff(await gh.pullDiff(o, number, big), { ignore: (f) => docs.isDoc(f) })];
  const lost = big.filter((f) => !isNoise(f) && !docs.isDoc(f)), missing = lost.length ? [{ name: fileList(lost), why: 'GitHub does not return changes of this size.' }] : [];
  const codeChanges = changes.filter((c) => c.kind === 'diff').length;
  const result = codeChanges ? await checkDrift({ units: docs.units, changes, client, threshold: config.threshold || DEFAULTS.threshold, parallel })
    : { findings: [], checked: [], stats: { sentences: docs.units.length, checked: 0, changes: 0, changesUsed: 0, dropped: 0 } };
  return { ...result, pages: docs.pages, skipped: docs.skipped, failed: docs.failed, sha: pr.head.sha, number, onlyDocs: !codeChanges && !missing.length, missing: [...missing, ...overLimit(result)] };
}

export async function weekly({ gh, o, branch, client, config, days = 7, maxPages = 500, reader = makeReader(), cache, parallel, now = Date.now() }) {
  const since = new Date(now - days * 864e5).toISOString();
  const docs = await loadUnits({ gh, o, ref: branch, config, maxPages, reader, cache });
  const prs = await gh.mergedSince(o, branch, since);
  const changes = [], src = [], missing = []; let compared = 0;
  const put = (list, from) => { for (const c of list) { changes.push(c); src.push(from); } };
  // An answer like "not found" concerns one item and is reported. Every other error stops the check, so that it can be repeated.
  const read = async (name, f) => { try { return await f(); } catch (e) { if (![404, 406, 410, 422].includes(e.status)) throw e; missing.push({ name, why: `GitHub answered with status ${e.status}.` }); return null; } };
  for (const pr of prs) {
    const from = { name: `#${pr.number}`, url: pr.html_url }, big = [];
    const text = await read(from.name, () => gh.pullDiff(o, pr.number, big)); if (text === null) continue;
    const diff = parseDiff(text, { ignore: (f) => docs.isDoc(f) }), lost = big.filter((f) => !isNoise(f) && !docs.isDoc(f)); compared++;
    if (lost.length) missing.push({ name: `${from.name}, ${fileList(lost)}`, why: 'GitHub does not return changes of this size.' });
    if (diff.length) { put(prNotes(pr), from); put(diff, from); }
  }
  if (prs.more) missing.push({ name: 'Older pull requests of this week', why: 'only the 2,000 most recently updated ones were read.' });
  const rels = await read('Releases', () => gh.releases(o, since)) || [];
  if (rels.more) missing.push({ name: 'Older releases of this week', why: 'only the newest 1,000 releases were read.' });
  for (const rel of rels) put(parseNotes(stripBody(rel.body)), { name: rel.name || rel.tag_name, url: rel.html_url });
  const result = await checkDrift({ units: docs.units, changes, client, threshold: config.threshold || DEFAULTS.threshold, maxSentences: 1500, parallel });
  missing.push(...overLimit(result));
  for (const f of result.findings) if (f.change) f.source = src[f.change.index];
  return { ...result, pages: docs.pages, skipped: docs.skipped, failed: docs.failed, missing, prs: compared, since, sha: branch };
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
  let size = 0, fit = 0; while (fit < out.length && (size += out[fit].length + 5) < 50000) fit++; // GitHub allows 65,536 characters
  out.length = fit;
  if (r.findings.length > fit) out.push(`…and ${r.findings.length - fit} more.`);
  return out.join('\n---\n');
}
/** True if pages or changes are missing in the comparison, with or without findings. */
export const gaps = (r) => Boolean(r.failed?.length || r.skipped || r.missing?.length);
/** What the result allows us to say: drift, clear, partial, unread, no-docs, no-change or no-match. */
export function stateOf(r) {
  if (r.findings.length) return 'drift';
  if (!r.pages) return r.failed?.length ? 'unread' : 'no-docs';
  if (r.onlyDocs) return 'no-change';
  if (gaps(r)) return 'partial';
  return r.stats.checked ? 'clear' : 'no-match';
}
const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
export const TITLES = {
  clear: (r) => `no conflict found in ${many(r.stats.checked, 'passage', 'passages')}`, partial: (r) => (r.missing?.length ? 'only part could be checked' : 'only part of the docs was checked'), unread: () => 'not checked, the docs could not be read',
  'no-docs': () => 'not checked, no documentation found', 'no-change': () => 'no product change to compare', 'no-match': () => 'no related passage found', drift: (r) => `${many(r.findings.length, 'passage looks', 'passages look')} out of date${gaps(r) ? ', some parts not checked' : ''}`,
};
const failedList = (r) => (r.failed?.length ? `\n**${many(r.failed.length, 'page', 'pages')} could not be read:**\n${r.failed.slice(0, 5).map((f) => `- ${esc(f.url)}: ${esc(f.why)}`).join('\n')}${r.failed.length > 5 ? `\n- and ${r.failed.length - 5} more` : ''}\n` : '');
const skippedNote = (r) => (r.skipped ? `\n**${many(r.skipped, 'page was', 'pages were')} over the page limit** and not checked.\n` : '');
const missingList = (r) => (r.missing?.length ? `\n**Changes that were not compared:**\n${r.missing.slice(0, 10).map((m) => `- ${esc(m.name)}: ${esc(m.why)}`).join('\n')}${r.missing.length > 10 ? `\n- and ${r.missing.length - 10} more` : ''}\n` : '');
const extras = (r) => `${failedList(r)}${skippedNote(r)}${missingList(r)}`;
const TEXT = {
  clear: (r) => `The check compared ${many(r.stats.checked, 'related passage', 'related passages')} with this pull request and found no conflict.`,
  partial: (r) => (r.stats.checked ? `No conflict found in the ${many(r.stats.checked, 'passage', 'passages')} that could be checked.` : 'No related passage was found in the part that could be read.'),
  unread: () => 'This pull request was **not checked** against your docs, because none of the pages could be read.',
  'no-docs': () => 'This pull request was **not checked**. No documentation files were found. Add `docs` or `docs-urls` to `.github/docs-drift.yml`.',
  'no-change': () => 'This pull request only changes documentation, tests or lock files, so there was nothing to compare.',
  'no-match': (r) => `None of the ${r.stats.sentences} passages shares specific terms with this pull request, so no passage was compared.`,
};
const foot = (r) => `\n<sub>Checked ${many(r.stats.checked, 'passage', 'passages')} on ${many(r.pages, 'page', 'pages')}.${r.stats.dropped ? ` ${many(r.stats.dropped, 'loosely related passage was', 'loosely related passages were')} not checked.` : ''} The percentage is the model's drift probability. Please review before you edit. [Docs Drift Guard](${SITE})</sub>`;
export function renderComment(o, r, marker = MARKER) {
  const st = stateOf(r), extra = extras(r);
  const text = st === 'drift' ? `This pull request changes something the documentation still describes the old way.\n\n${renderFindings(o, r)}` : TEXT[st](r);
  return `${marker}\n### Docs drift: ${TITLES[st](r)}\n${text}\n${extra}${foot(r)}`;
}
export function renderWeekly(o, r) {
  const st = stateOf(r), extra = extras(r);
  if (st === 'unread') return `The documentation was **not checked** this week, because none of the pages could be read.\n${extra}${foot(r)}`;
  if (st === 'no-docs') return `The documentation was **not checked** this week. No documentation files were found. Add \`docs\` or \`docs-urls\` to \`.github/docs-drift.yml\`.\n${foot(r)}`;
  return `Compared the documentation with ${many(r.prs, 'merged pull request', 'merged pull requests')} and the releases since ${r.since.slice(0, 10)}.\n\n**${r.findings.length ? TITLES.drift(r) : 'No conflict found in the passages that could be checked'}.**\n\n${renderFindings(o, r, 50)}\n${extra}${foot(r)}`;
}
