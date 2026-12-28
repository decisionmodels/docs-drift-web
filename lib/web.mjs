// Reads public documentation pages: size limits, time limits, robots.txt, no private networks.
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import dns from 'node:dns';
import net from 'node:net';

export const UA = 'DocsDriftGuard/1.0 (+https://kb-drift.decisionmodels.io/bot)';
export class FetchError extends Error { constructor(m, code) { super(m); this.code = code; } }

const block = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) block.addSubnet(a, p, 'ipv4');
export function isPrivate(ip) {
  const fam = net.isIP(ip);
  if (fam === 4) return block.check(ip, 'ipv4');
  if (fam !== 6) return true;
  // Only global unicast (2000::/3), minus ranges that embed or document other addresses.
  const v = new net.BlockList(); v.addSubnet('2000::', 3, 'ipv6');
  const bad = new net.BlockList(); for (const [a, p] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) bad.addSubnet(a, p, 'ipv6');
  return !v.check(ip, 'ipv6') || bad.check(ip, 'ipv6');
}
function guardedLookup(host, opts, cb) {
  dns.lookup(host, { all: true, verbatim: true }, (err, list) => {
    if (err) return cb(err);
    if (!list.length || list.some((a) => isPrivate(a.address))) return cb(new FetchError('This address is not public.', 'not_public'));
    if (opts.all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}

export async function get(url, { allowPrivate = false, maxBytes = 3e6, timeout = 10000, headers = {}, redirects = 4 } = {}) {
  let u;
  try { u = new URL(url); } catch { throw new FetchError('This is not a valid URL.', 'bad_url'); }
  if (!/^https?:$/.test(u.protocol)) throw new FetchError('Only http and https URLs work.', 'bad_url');
  if (u.username || u.password) throw new FetchError('URLs with a login are not supported.', 'bad_url');
  if (!allowPrivate) {
    if (u.port && !['80', '443'].includes(u.port)) throw new FetchError('Only the standard web ports work.', 'bad_url');
    const h = u.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(h) && isPrivate(h)) throw new FetchError('This address is not public.', 'not_public');
  }
  const res = await new Promise((resolve, reject) => {
    const req = (u.protocol === 'https:' ? https : http).get(u, {
      headers: { 'user-agent': UA, accept: 'text/html,text/markdown,text/plain,application/xml;q=0.9,*/*;q=0.5', 'accept-encoding': 'gzip, br, deflate', ...headers },
      signal: AbortSignal.timeout(timeout), ...(allowPrivate ? {} : { lookup: guardedLookup }),
    }, resolve);
    req.on('error', (e) => reject(e instanceof FetchError ? e : new FetchError(e.name === 'TimeoutError' || e.name === 'AbortError' ? 'The page took too long to answer.' : 'The page could not be reached.', 'unreachable')));
  });
  if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
    res.destroy();
    if (!redirects) throw new FetchError('Too many redirects.', 'redirects');
    return get(new URL(res.headers.location, u).href, { allowPrivate, maxBytes, timeout, headers: {}, redirects: redirects - 1 });
  }
  const enc = res.headers['content-encoding'];
  const un = enc === 'gzip' ? zlib.createGunzip() : enc === 'br' ? zlib.createBrotliDecompress() : enc === 'deflate' ? zlib.createInflate() : null;
  const stream = un ? res.pipe(un) : res;
  if (un) res.on('error', (e) => un.destroy(e));
  const chunks = []; let size = 0;
  try { for await (const c of stream) { size += c.length; if (size > maxBytes) { res.destroy(); throw new FetchError('The page is too large.', 'too_large'); } chunks.push(c); } }
  catch (e) { throw e instanceof FetchError ? e : new FetchError('The page could not be read.', 'unreachable'); }
  return { status: res.statusCode, url: u.href, type: res.headers['content-type'] || '', etag: res.headers.etag, modified: res.headers['last-modified'], body: Buffer.concat(chunks).toString('utf8') };
}

export function robotsAllows(txt, path, agent = 'docsdriftguard') {
  const groups = []; let g = null, lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const m = raw.replace(/#.*$/, '').match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i); if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2];
    if (k === 'user-agent') { if (!lastWasAgent) { g = { agents: [], rules: [] }; groups.push(g); } g.agents.push(v.toLowerCase()); lastWasAgent = true; continue; }
    lastWasAgent = false;
    if (g && (k === 'allow' || k === 'disallow') && v) g.rules.push([k === 'allow', v]);
  }
  const mine = groups.filter((x) => x.agents.some((a) => a !== '*' && agent.includes(a)));
  const rules = (mine.length ? mine : groups.filter((x) => x.agents.includes('*'))).flatMap((x) => x.rules);
  let best = [true, -1];
  for (const [ok, pat] of rules) {
    const re = new RegExp('^' + pat.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\?\$$/, '$'));
    if (re.test(path) && (pat.length > best[1] || (pat.length === best[1] && ok))) best = [ok, pat.length];
  }
  return best[0];
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', bdquo: '„', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', euro: '€', rarr: '→', larr: '←', copy: '©', middot: '·', bull: '•', times: '×', laquo: '«', raquo: '»', rsaquo: '›', zwnj: '', shy: '' };
export const decode = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => { if (e[0] === '#') { const c = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : ''; } return ENT[e] ?? m; });

export function htmlToText(html) {
  let h = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript|svg|template|iframe|select|button|dialog)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const title = decode((h.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').replace(/\s+/g, ' ').trim();
  const pickBlock = (re) => { const m = h.match(re); return m && m[0].replace(/<[^>]+>/g, '').trim().length > 200 ? m[0] : null; };
  h = pickBlock(/<main\b[\s\S]*<\/main\s*>/i) || pickBlock(/<article\b[\s\S]*<\/article\s*>/i) || (h.match(/<body\b[\s\S]*/i) || [h])[0];
  h = h.replace(/<(nav|header|footer|aside|form)\b[\s\S]*?<\/\1\s*>/gi, (m) => (/<h1\b/i.test(m) ? (m.match(/<h1\b[\s\S]*?<\/h1>/i) || [''])[0] : ' '));
  h = h.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi, (_, c) => `\n\n\`\`\`\n${c.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')}\n\`\`\`\n\n`.replace(/ /g, '\u0001').replace(/\n/g, '\u0002'));
  h = h.replace(/\s+/g, ' ')
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi, (_, l, c) => `\n\n${'#'.repeat(+l)} ${c.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')}\n\n`)
    .replace(/<li\b[^>]*>/gi, '\n- ').replace(/<tr\b[^>]*>/gi, '\n| ').replace(/<\/t[dh]\s*>/gi, ' | ')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/?(p|div|section|article|main|ul|ol|table|tbody|thead|blockquote|dl|dt|dd|figure|figcaption|details|summary|body)\b[^>]*>/gi, '\n\n')
    .replace(/<[^>]+>/g, '');
  const text = decode(h).replace(/\u0002/g, '\n').replace(/\u0001/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/^[ \t]+(?=\S)/gm, '').replace(/^- *\n+(?=\S)/gm, '- ').replace(/\n{3,}/g, '\n\n').trim();
  return { title, text };
}

export function makeReader({ allowPrivate = false } = {}) {
  const robots = new Map();
  const hour = 36e5;
  async function allowed(url) {
    const u = new URL(url);
    for (const [k, v] of robots) if (Date.now() - v.at > hour) robots.delete(k);
    if (!robots.has(u.origin)) robots.set(u.origin, { at: Date.now(), body: get(`${u.origin}/robots.txt`, { allowPrivate, maxBytes: 5e5, timeout: 5000 }).then((r) => (r.status === 200 ? r.body : ''), () => '') });
    return robotsAllows(await robots.get(u.origin).body, u.pathname + u.search);
  }
  async function page(url, known) { // known: an earlier copy, used only if the server confirms that nothing changed
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    try { new URL(url); } catch { throw new FetchError('This is not a valid URL.', 'bad_url'); }
    if (!(await allowed(url))) throw new FetchError('The robots.txt of this site does not allow automated reading. Please paste the text instead.', 'robots');
    const r = await get(url, { allowPrivate, headers: { ...(known?.etag ? { 'if-none-match': known.etag } : {}), ...(known?.modified ? { 'if-modified-since': known.modified } : {}) } });
    if (r.status === 304 && known) return known;
    const mark = { url: r.url, etag: r.etag, modified: r.modified };
    if (r.status !== 200) throw new FetchError(`The page answered with status ${r.status}.`, 'status');
    if (/html/i.test(r.type) || /^\s*<(!doctype|html)/i.test(r.body)) return { ...mark, ...htmlToText(r.body) };
    if (/text|markdown|json|xml/i.test(r.type)) return { ...mark, title: '', text: r.body };
    throw new FetchError('This URL is not a text page.', 'type');
  }
  async function expand(urls, max = 20000) { // page URLs and sitemaps -> page URLs
    const out = new Set(); const queue = [...urls]; let maps = 0;
    while (queue.length && out.size < max) {
      const url = queue.shift();
      if (!/\.xml(\.gz)?($|\?)/i.test(url)) { out.add(url); continue; }
      if (++maps > 50) throw new FetchError('The sitemap has more than 50 parts. Please list the parts you need.', 'sitemap');
      const r = await get(url, { allowPrivate, maxBytes: 1e7 });
      if (r.status !== 200) throw new FetchError(`The sitemap ${url} answered with status ${r.status}.`, 'status');
      const isIndex = /<sitemapindex/i.test(r.body);
      for (const m of r.body.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)/gi)) { const l = decode(m[1]); if (isIndex) queue.push(l); else if (out.size < max) out.add(l); }
    }
    return [...out].slice(0, max);
  }
  return { page, expand };
}
