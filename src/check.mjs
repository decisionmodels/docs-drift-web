import { parseChange, splitDoc, checkDrift, makeClient, ApiError, looksLikeDiff } from '../lib/engine.mjs';
import { makeReader, FetchError } from '../lib/web.mjs';
import { publicApi } from './github-app.mjs';
import { limited } from './util.mjs';

export class InputError extends Error { constructor(code, detail) { super(code); this.code = code; this.detail = detail; } }
const MAX_DOC = 60000, MAX_CHANGE = 60000, MAX_PASSAGES = 150;
const isUrl = (s) => /^(https?:\/\/)?[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/i.test(s) && !/\s/.test(s);

async function readChange(raw) {
  const s = raw.trim();
  if (!s) throw new InputError('change_empty');
  if (!isUrl(s)) return s;
  const m = s.match(/github\.com\/([\w.-]+)\/([\w.-]+)\/(?:pull\/(\d+)|releases\/tag\/([^/?#]+)|compare\/([^?#]+)|commit\/([0-9a-f]{7,40}))/i);
  const gh = await publicApi();
  try {
    if (m) {
      const o = { owner: m[1], repo: m[2] }, base = `/repos/${m[1]}/${m[2]}`;
      if (m[3]) { const [pr, diff] = await Promise.all([gh.pull(o, m[3]), gh.pullDiff(o, m[3])]); return `${diff}\n`.slice(0, MAX_CHANGE * 4) || pr.title; }
      if (m[4]) { const r = await gh.call(`${base}/releases/tags/${encodeURIComponent(decodeURIComponent(m[4]))}`); return r.body || r.name || ''; }
      return await gh.call(m[5] ? `${base}/compare/${m[5]}` : `${base}/commits/${m[6]}`, { accept: 'application/vnd.github.diff', raw: true });
    }
  } catch (e) { throw new InputError(e.status === 403 || e.status === 429 ? 'github_busy' : 'github_unreadable'); }
  return (await makeReader().page(s)).text;
}

export async function runCheck({ change, docs }) {
  if (typeof change !== 'string' || typeof docs !== 'string') throw new InputError('bad_request');
  if (change.length > MAX_CHANGE || docs.length > MAX_DOC) throw new InputError('too_long');
  const t0 = Date.now(); const d = docs.trim();
  if (!d) throw new InputError('docs_empty');
  let source = '', title = '', docText = d, changeText;
  try {
    const [c, p] = await Promise.all([readChange(change), isUrl(d) ? makeReader().page(d) : null]);
    changeText = c; if (p) { docText = p.text; source = p.url; title = p.title; }
  } catch (e) { if (e instanceof FetchError) throw new InputError('page', e.message); throw e; }
  const changes = parseChange(changeText), units = splitDoc(docText, source || 'docs');
  if (!changes.length) throw new InputError(looksLikeDiff(changeText) ? 'diff_no_change' : 'change_unreadable');
  if (!units.length) throw new InputError(source ? 'docs_no_text' : 'docs_unreadable');
  const base = makeClient({ apiKey: process.env.DM_API_KEY, retries: 4 });
  try {
    const r = await checkDrift({ units, changes, client: { ask: (s, q) => limited(() => base.ask(s, q), 0) }, maxSentences: MAX_PASSAGES, parallel: 4 });
    return { source, title, ms: Date.now() - t0, stats: r.stats, passages: r.checked.map((c) => ({ text: c.text, heading: c.heading, status: c.status, drift: c.drift, change: c.change && { file: c.change.file, before: c.change.before, after: c.change.after, text: c.change.text } })) };
  } catch (e) { if (e instanceof ApiError) throw new InputError('model_busy', String(e.status)); throw e; }
}
