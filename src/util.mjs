import crypto from 'node:crypto';
export const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// Logs carry counters and error classes only, never repository names, texts or addresses.
export const log = (event, data = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), event, ...data }));

const salt = crypto.randomBytes(16);
const hits = new Map();
export function rateLimit(kind, ip, max, windowMs) {
  const key = kind + crypto.createHmac('sha256', salt).update(ip).digest('base64url').slice(0, 22), now = Date.now();
  const e = hits.get(key); if (!e || e.until < now) { hits.set(key, { n: 1, until: now + windowMs }); return 0; }
  return ++e.n > max ? Math.ceil((e.until - now) / 1000) : 0;
}
setInterval(() => { const n = Date.now(); for (const [k, e] of hits) if (e.until < n) hits.delete(k); }, 60000).unref();

// The model key allows 4 parallel requests. Visitors (priority 0) go before background jobs (1).
let active = 0; const wait = [[], []];
export async function limited(fn, prio = 0) {
  if (active >= 4) await new Promise((r) => wait[prio].push(r)); else active++;
  try { return await fn(); } finally { const next = wait[0].shift() || wait[1].shift(); if (next) next(); else active--; }
}
const SECRET = process.env.STATE_SECRET || crypto.randomBytes(32).toString('hex');
const mac = (s) => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
export function sign(data, ttl = 864e5) { const b = Buffer.from(JSON.stringify({ ...data, exp: Date.now() + ttl })).toString('base64url'); return `${b}.${mac(b)}`; }
export function unsign(s, anyAge = false) {
  const [b, m] = String(s || '').split('.'); if (!b || !m) return null;
  const a = Buffer.from(mac(b)), c = Buffer.from(m); if (a.length !== c.length || !crypto.timingSafeEqual(a, c)) return null;
  const d = JSON.parse(Buffer.from(b, 'base64url')); return anyAge || d.exp > Date.now() ? d : null;
}
