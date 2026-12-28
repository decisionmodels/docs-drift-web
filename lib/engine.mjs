// Docs Drift Guard engine. No dependencies. Shared by the GitHub Action and the hosted app.

export const DEFAULTS = {
  baseUrl: 'https://api.decisionmodels.io',
  model: 'reax-1.5',
  threshold: 0.6,
  maxSentences: 240,
  maxChanges: 10000, // only the 12 closest changes are sent with each group of passages
  parallel: 3,
};

// ---------- text helpers ----------
const STOP = new Set(('the a an and or of to in on for with is are be was were it its this that these those you your we our can will from by as at if not no do does ' +
  'has have had into out up more than then when which who how all any each new now use used using also via per add added adds update updated updates fix fixed fixes change changed changes ' +
  'der die das und oder ein eine einer eines den dem des im in am an auf für mit ist sind war wird werden nicht kein keine sie ihr ihre wir unser zu zum zur von vom bei als auch wenn dass ' +
  'const let var function return import export class null undefined true false string number').split(' '));

export function tokens(s) {
  const out = [];
  const spaced = String(s).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  for (const w of spaced.match(/[\p{L}\p{N}]+/gu) || []) {
    if (STOP.has(w) || (w.length < 2 && !/\d/.test(w))) continue;
    out.push(w.length > 5 ? w.replace(/(ings?|ies|ied|ers?|ed|es|s|en|n)$/u, '') : w.replace(/s$/u, ''));
  }
  return out;
}

const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

/** Cuts a long text at spaces, so that nothing is lost. */
export function wrap(s, n) {
  const out = [];
  for (let t = s; t; ) {
    if (t.length <= n) { out.push(t); break; }
    const m = t.length < 2 * n ? Math.ceil(t.length / 2) + 20 : n, k = t.lastIndexOf(' ', Math.min(m, n)), at = k > n / 4 ? k : n; // the last two parts have a similar length
    out.push(t.slice(0, at).trimEnd()); t = t.slice(at).trimStart();
  }
  return out;
}
/** Splits a long replaced block into parts whose old and new lines belong together. */
function parts(rem, add, maxRem = 500, maxAdd = 700) {
  const a = rem.flatMap((l) => wrap(l, 400)), b = add.flatMap((l) => wrap(l, 400)), out = [];
  const cut = (x, y, from, to) => [x.slice(Math.round(from * x.length), Math.round(to * x.length)).join('\n').trim(), y.slice(Math.round(from * y.length), Math.round(to * y.length)).join('\n').trim()];
  const go = (from, to, depth) => {
    const p = cut(a, b, from, to);
    if ((p[0].length > maxRem || p[1].length > maxAdd) && depth < 16) { const mid = (from + to) / 2; go(from, mid, depth + 1); go(mid, to, depth + 1); } else if (p[0] || p[1]) out.push(p);
  };
  go(0, 1, 0);
  return out;
}

// ---------- change parsing ----------
const SKIP_FILE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Cargo\.lock|composer\.lock|go\.sum|uv\.lock)$|\.(min\.(js|css)|map|snap|svg|png|jpe?g|gif|ico|woff2?|pdf)$|(^|\/)(node_modules|dist|vendor|__snapshots__)\//i;
const TEST_FILE = /(^|\/)(tests?|__tests__|spec|e2e|fixtures)\/|\.(test|spec)\.[a-z]+$/i;

export const looksLikeDiff = (t) => /^(diff --git |@@ .*@@|--- (a\/|\/dev\/null)|\+\+\+ (b\/|\/dev\/null))/m.test(t);

/** Lock files, tests, pictures and the like never describe a product change. */
export const isNoise = (file) => SKIP_FILE.test(file) || TEST_FILE.test(file);

export function parseDiff(diff, { ignore = () => false } = {}) {
  const items = [];
  let file = '';
  let rem = [], add = [], ctx = '';
  const flush = () => {
    const list = parts(rem, add); rem = []; add = [];
    for (const [before, after] of list) one(before, after);
  };
  const one = (before, after) => {
    if (!before && !after) return;
    if (before.replace(/\s+/g, '') === after.replace(/\s+/g, '')) return;
    if (!/[\p{L}\p{N}]/u.test(before + after)) return;
    const text = (file ? `File ${file}${ctx ? ` (${ctx})` : ''}\n` : '') +
      (before ? `Removed: ${clip(before, 500)}\n` : '') + (after ? `Added: ${clip(after, 700)}` : '');
    items.push({ kind: 'diff', file, before: clip(before, 500), after: clip(after, 700), text: text.trim() });
  };
  let skip = false;
  const lines = diff.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const header = (/^--- /.test(line) && /^\+\+\+ /.test(lines[i + 1] || '')) || (/^\+\+\+ /.test(line) && /^--- /.test(lines[i - 1] || ''));
    if (line.startsWith('diff --git ')) { flush(); file = (line.match(/ b\/(.+)$/) || [])[1] || ''; skip = SKIP_FILE.test(file) || TEST_FILE.test(file) || ignore(file); ctx = ''; continue; }
    if (header && line[0] === '+') { const f = line.slice(4).replace(/^b\//, '').trim(); if (f !== '/dev/null') { file = f; skip = SKIP_FILE.test(file) || TEST_FILE.test(file) || ignore(file); } continue; }
    if (header) { flush(); continue; }
    if (/^(index |new file|deleted file|similarity|rename |old mode|new mode|Binary )/.test(line)) continue;
    if (line.startsWith('@@')) { flush(); ctx = clip((line.match(/@@.*?@@\s*(.*)$/) || [])[1] || '', 80); continue; }
    if (skip) continue;
    if (line.startsWith('-')) { if (add.length) flush(); rem.push(line.slice(1)); }
    else if (line.startsWith('+')) add.push(line.slice(1));
    else flush();
  }
  flush();
  return items;
}

export function parseNotes(text) {
  const items = [];
  let head = '', cur = '';
  const flush = () => {
    const t = cur.replace(/\*\*|__/g, '').replace(/\s+/g, ' ').trim(); cur = '';
    if (t.length >= 4 && /\p{L}/u.test(t)) for (const x of wrap(t, 600)) items.push({ kind: 'note', file: '', before: '', after: '', text: clip(head ? `${head}: ${x}` : x, 700), quote: clip(x, 500) });
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line.trim()) { flush(); continue; }
    const h = line.match(/^#{1,6}\s+(.*)$/);
    if (h) { flush(); head = clip(h[1].replace(/[*_`]/g, '').trim(), 60); continue; }
    if (/^\s*([-*+•]|\d+[.)])\s+/.test(line)) { flush(); cur = line.replace(/^\s*([-*+•]|\d+[.)])\s+/, ''); continue; }
    cur += (cur ? ' ' : '') + line.trim();
    // Prose without bullets: one change per line that already ends like a sentence.
    if (/[.!?]$/.test(line)) flush();
  }
  flush();
  return items;
}

export const parseChange = (text, opts) => (looksLikeDiff(text) ? parseDiff(text, opts) : parseNotes(text));

// ---------- docs parsing ----------
const seg = new Intl.Segmenter('en', { granularity: 'sentence' });
function sentences(p) {
  const out = [];
  for (const { segment } of seg.segment(p)) {
    const s = segment.trim();
    if (!s) continue;
    const prev = out[out.length - 1];
    if (prev && (/\b(e\.g|i\.e|z\.B|bzw|ca|approx|vs|No|Nr)\.$/.test(prev) || s.length < 4 || /^[a-z0-9(]/.test(s) && !/[.!?]$/.test(prev))) out[out.length - 1] = `${prev} ${s}`;
    else out.push(s);
  }
  return out;
}
const mdPlain = (s) => s.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/<[^>]+>/g, '').replace(/(\*\*|__)(.*?)\1/g, '$2').replace(/(^|\s)[*_]([^*_]+)[*_](?=\s|[.,;:!?]|$)/g, '$1$2').trim();

export function splitDoc(text, path = '') {
  const units = [];
  let title = '', heading = '', buf = '', bufLine = 0, fence = null, code = [], codeLine = 0;
  const lines = String(text).split(/\r?\n/);
  let i = 0;
  if (lines[0]?.trim() === '---') { const end = lines.indexOf('---', 1); if (end > 0 && end < 60) { const t = lines.slice(1, end).join('\n').match(/^title:\s*["']?(.+?)["']?\s*$/m); if (t) title = t[1]; i = end + 1; } }
  const push = (t, line, isCode = false, context = '') => {
    const s = t.replace(/\s+/g, ' ').trim();
    const long = s.length > 600; // a very long sentence is compared in parts
    if (s.length >= 8 && /\p{L}{2}/u.test(s)) for (const x of wrap(s, 600)) units.push({ path, line, title, heading, text: x, code: isCode, ...(context || long ? { context: clip(context || s, 500) } : {}) });
  };
  let tableHead = '', lead = '';
  const flush = () => {
    if (buf.trim()) {
      const whole = mdPlain(buf), parts = sentences(whole);
      // A sentence keeps its paragraph as context, a list item the line that introduces the list.
      for (const s of parts) push(s, bufLine, false, [lead, parts.length > 1 ? whole.replace(/\s+/g, ' ') : ''].filter(Boolean).join(' '));
      if (/:$/.test(whole)) lead = clip(whole.replace(/\s+/g, ' '), 200); else if (!item) lead = '';
    }
    buf = '';
  };
  let item = false;
  for (; i < lines.length; i++) {
    const line = lines[i], n = i + 1;
    const f = line.match(/^\s*(```+|~~~+)/);
    if (f) {
      if (fence === null) { flush(); fence = f[1]; code = []; codeLine = n + 1; }
      else if (f[1][0] === fence[0]) { fence = null; for (let k = 0; k < code.length; k += 6) push(code.slice(k, k + 6).join('\n'), codeLine + k, true); }
      continue;
    }
    if (fence !== null) { code.push(line); continue; }
    if (!line.trim()) { flush(); tableHead = ''; continue; }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) { flush(); const t = mdPlain(h[2]).replace(/#+$/, '').trim(); if (h[1].length === 1 && !title) title = t; heading = t; lead = ''; tableHead = ''; continue; }
    if (/^\s*(import |export |<!--)/.test(line) || /^\s*[|:\-\s]+$/.test(line)) { flush(); continue; }
    if (/^\s*\|/.test(line)) { flush(); const row = mdPlain(line.replace(/^\s*\||\|\s*$/g, '').replace(/\|/g, ' · ')).replace(/\s+/g, ' '); push(row, n, false, tableHead); if (!tableHead) tableHead = `Table columns: ${row}`; continue; }
    tableHead = '';
    if (/^\s*([-*+•]|\d+[.)]|>)\s+/.test(line)) { flush(); item = true; buf = line.replace(/^\s*([-*+•]|\d+[.)]|>)\s+/, ''); bufLine = n; continue; }
    if (!buf) { bufLine = n; item = false; }
    buf += (buf ? ' ' : '') + line.trim();
  }
  flush();
  if (fence !== null) for (let k = 0; k < code.length; k += 6) push(code.slice(k, k + 6).join('\n'), codeLine + k, true);
  return units;
}

// ---------- candidate selection (local, term based) ----------
export async function rank(units, changes, max) {
  const df = new Map();
  const ut = units.map((u) => new Set(tokens(`${u.text} ${u.heading}`)));
  for (const t of ut) for (const w of t) df.set(w, (df.get(w) || 0) + 1);
  const N = units.length || 1;
  const idf = (w) => Math.log(1 + N / (df.get(w) || 1));
  const ct = changes.map((c) => new Set(tokens(`${c.text}`)));
  const inv = new Map();
  ct.forEach((t, i) => { for (const w of t) { if (!inv.has(w)) inv.set(w, []); inv.get(w).push(i); } });
  const scored = []; let last = Date.now();
  for (let i = 0; i < units.length; i++) {
    if (Date.now() - last > 25) { await new Promise((r) => setImmediate(r)); last = Date.now(); } // a server stays responsive
    const per = new Map();
    for (const w of ut[i]) for (const c of inv.get(w) || []) per.set(c, (per.get(c) || 0) + idf(w) / Math.sqrt(4 + ct[c].size));
    const top = []; // the 12 closest changes, more are never sent
    for (const [c, v] of per) {
      if (top.length === 12 && v <= top[11][1]) continue;
      let k = top.length; while (k && top[k - 1][1] < v) k--;
      top.splice(k, 0, [c, v]); if (top.length > 12) top.pop();
    }
    scored.push({ u: units[i], i, score: top[0]?.[1] || 0, changes: top.map(([c]) => c) });
  }
  if (units.length <= max) return { picked: scored, dropped: 0 };
  const hit = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score);
  const picked = hit.slice(0, max).sort((a, b) => a.i - b.i);
  return { picked, dropped: Math.max(0, hit.length - max) };
}

// ---------- model call ----------
export class ApiError extends Error { constructor(msg, status, code) { super(msg); this.status = status; this.code = code; } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function makeClient({ apiKey, baseUrl = DEFAULTS.baseUrl, model = DEFAULTS.model, fetchImpl = fetch, retries = 5 }) {
  const usage = { requests: 0, inputTokens: 0 };
  async function ask(state, questions) {
    for (let attempt = 0; ; attempt++) {
      let res, body;
      try {
        res = await fetchImpl(`${baseUrl}/v1/systemone`, {
          method: 'POST',
          headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json', 's1-region': 'eu', 'user-agent': 'docs-drift-guard/1' },
          body: JSON.stringify({ model, state, questions }),
          signal: AbortSignal.timeout(40000),
        });
        body = await res.json().catch(() => ({}));
      } catch (e) {
        if (attempt >= retries) throw new ApiError(`Model API not reachable (${e.name})`, 0, 'network');
        await sleep(400 * 2 ** attempt); continue;
      }
      if (res.ok) { usage.requests++; usage.inputTokens += body.usage?.input_tokens || 0; return body.answers; }
      const code = body.error?.code || `http_${res.status}`;
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        const ra = Number(res.headers.get('retry-after')) || 0;
        await sleep(Math.min(15000, Math.max(ra * 1000, 400 * 2 ** attempt))); continue;
      }
      throw new ApiError(body.error?.message || `Model API answered ${res.status}`, res.status, code);
    }
  }
  return { ask, usage };
}

async function pool(list, n, fn) {
  const out = new Array(list.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (next < list.length) { const i = next++; out[i] = await fn(list[i], i); } }));
  return out;
}

export const VERDICT_CRITERIA = {
  contradicted: 'At least one product change makes this passage factually wrong: it names a price, number, limit, label, menu path, step, command, default or feature that no longer exists or now has a different value.',
  outdated: 'The passage is not flatly wrong, but a product change makes it incomplete or misleading, for example it omits a step that is now required or describes an older way of doing it.',
  ok: 'No product change affects this passage. It is still accurate, it already describes the new state, the changes are about a different option, feature or value, or they only add something this passage does not claim to cover.',
};

/**
 * Check documentation units against change items.
 * Returns findings (sorted by drift probability) plus counters. Nothing is stored.
 */
export async function checkDrift({ units, changes, client, threshold = DEFAULTS.threshold, maxSentences = DEFAULTS.maxSentences, maxChanges = DEFAULTS.maxChanges, parallel = DEFAULTS.parallel }) {
  const allChanges = changes.length;
  const used = changes.slice(0, maxChanges);
  const { picked, dropped } = await rank(units, used, maxSentences);
  if (!used.length || !picked.length) return { findings: [], checked: [], stats: { sentences: units.length, checked: 0, changes: allChanges, changesUsed: used.length, dropped } };

  const groups = []; // three passages share a request
  for (let k = 0; k < picked.length; k += 3) groups.push(picked.slice(k, k + 3));
  const verdicts = (await pool(groups, parallel, async (g) => {
    const want = new Set();
    for (let k = 0; want.size < 12 && k < used.length; k++) for (const p of g) if (p.changes[k] !== undefined && want.size < 12) want.add(p.changes[k]);
    for (let k = 0; want.size < Math.min(12, used.length); k++) want.add(k);
    const ids = [...want].sort((a, b) => a - b);
    const state = {
      product_changes: Object.fromEntries(ids.map((c) => [`change_${c + 1}`, used[c].text])),
      documentation: Object.fromEntries(g.map((p, k) => [`passage_${k + 1}`, { page: p.u.title || p.u.path || undefined, section: p.u.heading || undefined, context: p.u.context, text: p.u.text }])),
    };
    const q = {};
    g.forEach((p, k) => { q[`p${k + 1}`] = { type: 'choice', instructions: `The product changes listed under product_changes have just shipped. Judge only passage_${k + 1} of the documentation: "${p.u.text}" Is it still correct for a reader today?`, criteria: VERDICT_CRITERIA }; });
    const a = await client.ask(state, q);
    return g.map((p, k) => { const pr = a[`p${k + 1}`].probabilities; return { ...p, ids, probabilities: pr, drift: Math.min(1, (pr.contradicted || 0) + (pr.outdated || 0)) }; });
  })).flat();

  const flagged = verdicts.filter((v) => v.drift >= threshold);
  // Second question: which change is the reason.
  await pool(flagged, parallel, async (v) => {
    if (used.length === 1) { v.reason = 0; v.reasonProb = 1; return; }
    const ids = v.ids;
    const a = await client.ask({ passage: v.u.text, section: v.u.heading || undefined }, { r: { type: 'choice', instructions: 'Which product change makes this documentation passage wrong or outdated?', criteria: Object.fromEntries(ids.map((c) => [`change_${c + 1}`, used[c].text])) } }).catch((e) => { if (ids.length < 2) return null; throw e; });
    if (!a) { v.reason = ids[0]; v.reasonProb = 1; return; }
    v.reason = Number(a.r.choice.split('_')[1]) - 1; v.reasonProb = a.r.probabilities[a.r.choice];
  });
  const shape = (v) => ({
    path: v.u.path, line: v.u.line, title: v.u.title, heading: v.u.heading, text: v.u.text,
    drift: round(v.drift), status: v.drift >= threshold ? (v.probabilities.contradicted >= v.probabilities.outdated ? 'contradicted' : 'outdated') : 'ok',
    probabilities: Object.fromEntries(Object.entries(v.probabilities).map(([k, x]) => [k, round(x)])),
    ...(v.reason === undefined ? {} : { change: { index: v.reason, file: used[v.reason].file, before: used[v.reason].before, after: used[v.reason].after, text: used[v.reason].quote || used[v.reason].text } }),
  });
  const checked = verdicts.map(shape);
  return {
    findings: checked.filter((c) => c.status !== 'ok').sort((a, b) => b.drift - a.drift),
    checked,
    stats: { sentences: units.length, checked: verdicts.length, changes: allChanges, changesUsed: used.length, dropped },
  };
}
const round = (x) => Math.round(x * 1000) / 1000;
