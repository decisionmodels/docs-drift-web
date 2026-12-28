// Memory cache whose entries are really removed when their time is over, also if nobody reads them again.
export function expiringCache({ ttl, max, now = Date.now }) {
  const m = new Map();
  const sweep = () => { for (const [k, e] of m) if (now() - e.at >= ttl) m.delete(k); };
  return {
    get(k) { const e = m.get(k); if (!e) return null; if (now() - e.at >= ttl) { m.delete(k); return null; } return e.v; },
    set(k, v) { m.delete(k); if (m.size >= max) m.delete(m.keys().next().value); m.set(k, { at: now(), v }); },
    sweep, get size() { return m.size; },
  };
}
