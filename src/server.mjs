import http from 'node:http';
import { readFileSync } from 'node:fs';
import { page, BASE, ROUTES, REPO, YAML } from './layout.mjs';
import { render } from './pages.mjs';
import { legal } from './legal.mjs';
import { runCheck, InputError } from './check.mjs';
import * as stripe from './stripe.mjs';
import * as gh from './github-app.mjs';
import { h, log, rateLimit, sign, unsign } from './util.mjs';

const PORT = Number(process.env.PORT || 3000);
const hostedOpen = () => gh.ready() && stripe.checkoutReady();
const FILES = Object.fromEntries([['site.css', 'text/css; charset=utf-8'], ['app.js', 'text/javascript; charset=utf-8'], ['favicon.svg', 'image/svg+xml'], ['og.png', 'image/png'], ...['inter-tight-latin', 'inter-latin', 'ibm-plex-mono-latin-400'].map((f) => [`fonts/${f}.woff2`, 'font/woff2'])].flatMap(([f, type]) => { try { return [[`/${f}`, { type, body: readFileSync(new URL(`../public/${f}`, import.meta.url)) }]]; } catch { return []; } }));
const SEC = {
  'strict-transport-security': 'max-age=31536000', 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'x-frame-options': 'DENY', 'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://bh-analytics.app.mintapis.com; form-action 'self' https://checkout.stripe.com https://github.com; base-uri 'none'; frame-ancestors 'none'",
};
const send = (res, status, body, type = 'text/html; charset=utf-8', extra = {}) => { res.writeHead(status, { ...SEC, 'content-type': type, 'cache-control': 'no-store', ...extra }); res.end(body); };
const json = (res, status, o) => send(res, status, JSON.stringify(o), 'application/json');
const go = (res, to) => send(res, 303, '', 'text/plain', { location: to });
const ipOf = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',').at(-1).trim();
async function body(req, max) { const c = []; let n = 0; for await (const x of req) { n += x.length; if (n > max) throw new InputError('too_long'); c.push(x); } return Buffer.concat(c); }
const simple = (lang, title, html, status = 200) => [status, page({ lang, path: '/_', title: `${title} | Docs Drift Guard`, desc: title, noindex: true, body: `<div class="wrap hero"><h1>${title}</h1>${html}</div>` })];
const mail = '<a href="mailto:info@decisionmodels.io">info@decisionmodels.io</a>';
const done = (lang, account) => { const de = lang === 'de'; return simple(lang, de ? 'Alles bereit' : 'You are all set', `<p class="lead">${de ? `Docs Drift Guard prüft jetzt die Pull Requests von <b>${h(account)}</b>. Offene Pull Requests werden gerade nachgeholt.` : `Docs Drift Guard now checks the pull requests of <b>${h(account)}</b>. Open pull requests are being checked right now.`}</p><h2>${de ? 'Optional: Doku festlegen' : 'Optional: choose your docs'}</h2><p>${de ? 'Ohne Einstellung lesen wir README.md und Markdown in docs, doc, documentation, help und content. Für ein öffentliches Hilfe-Center oder andere Ordner legen Sie im Repository die Datei <code>.github/docs-drift.yml</code> an:' : 'By default we read README.md and Markdown in docs, doc, documentation, help and content. For a public help center or other folders, add the file <code>.github/docs-drift.yml</code> to your repository:'}</p><pre><code>docs:
  - docs/**/*.md
docs-urls:
  - https://help.example.com/sitemap.xml
ignore:
  - docs/archive/**
threshold: 0.6</code></pre><p>${de ? 'Fragen? Schreiben Sie an' : 'Questions? Write to'} ${mail}.</p>`); };

const INDEXNOW = '6b4779beb742840f39a0668f43476a4b';
let day = '', dayCount = 0;
const DAILY = Number(process.env.DEMO_DAILY_LIMIT || 3000);
let setupCode = null;

// Links a paid plan to one installation. It moves only if its old installation was removed from GitHub, for example after a new installation.
async function connect(subId, v) {
  const s = await stripe.getSubscription(subId);
  if (!stripe.LIVE.has(s.status) || (s.metadata.installation_id && s.metadata.installation_id !== v.id && !await gh.isGone(s.metadata.installation_id))) return false;
  const other = (await stripe.plans(true)).get(v.id);
  if (other && other.id !== subId) { log('second_plan'); return 'taken'; } // one plan is enough for an account
  await stripe.bind(subId, v.id, v.account); await stripe.plans(true); gh.catchUp(v.id).catch(() => {}); log('bound'); return true;
}

const taken = (l, subId, account) => { const d = l === 'de'; return simple(l, d ? 'Dieses Konto hat schon einen Tarif' : 'This account already has a plan', `<p class="lead">${d ? `<b>${h(account)}</b> wird bereits geprüft. Der neue Tarif ist für dieses Konto nicht nötig.` : `<b>${h(account)}</b> is already being checked. It does not need the new plan.`}</p><p>${d ? `Schreiben Sie an ${mail}. Wir kündigen den doppelten Tarif und erstatten ihn. Oder nutzen Sie ihn für ein anderes Konto:` : `Write to ${mail}. We will cancel the duplicate plan and refund it. Or use it for another account:`}</p><p><a class="btn alt" href="${h(gh.installUrl(sign({ sub: subId, lang: l }, 7 * 864e5)))}">${d ? 'Anderes Konto verbinden' : 'Connect another account'}</a></p>`, 409); };

async function handle(req, res) {
  const u = new URL(req.url, 'http://x'); let p = u.pathname; const get = req.method === 'GET' || req.method === 'HEAD';
  if (get && FILES[p]) return send(res, 200, FILES[p].body, FILES[p].type, { 'cache-control': u.search || p.startsWith('/fonts') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600' });
  if (p === '/healthz') return json(res, 200, { ok: true, hosted: hostedOpen(), rev: process.env.SOURCE_COMMIT || '' });
  if (get && p.length > 1 && p.endsWith('/')) return send(res, 301, '', 'text/plain', { location: p.replace(/\/+$/, '') + u.search });
  const lang = p === '/de' || p.startsWith('/de/') ? 'de' : 'en', de = lang === 'de';

  if (get) {
    const html = render(p, hostedOpen()) || legal(p);
    if (html) return send(res, 200, html, undefined, { 'cache-control': 'public, max-age=300' });
    if (p === '/robots.txt') return send(res, 200, `User-agent: *\nDisallow: /welcome\nDisallow: /github/\n\nSitemap: ${BASE}/sitemap.xml\n`, 'text/plain; charset=utf-8');
    if (p === '/sitemap.xml') return send(res, 200, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${ROUTES.flatMap((r) => r.map((x) => `<url><loc>${BASE}${x}</loc><lastmod>2026-12-28</lastmod><xhtml:link rel="alternate" hreflang="en" href="${BASE}${r[0]}"/><xhtml:link rel="alternate" hreflang="de" href="${BASE}${r[1]}"/></url>`)).join('\n')}\n</urlset>\n`, 'application/xml; charset=utf-8');
    if (p === `/${INDEXNOW}.txt`) return send(res, 200, INDEXNOW, 'text/plain; charset=utf-8'); // public proof for search engines, not a secret
    if (p === '/llms.txt') return send(res, 200, `# Docs Drift Guard\n\n> Finds documentation and help center passages that a pull request or release makes outdated. Free check on the website, open source GitHub Action, hosted GitHub App for EUR 39 per month plus VAT.\n\n- [Free check](${BASE}/)\n- [GitHub Action setup](${BASE}/github-action-docs-check)\n- [Pricing](${BASE}/pricing)\n- [Docs drift detector](${BASE}/docs-drift-detector)\n- [Help center audit and checklist](${BASE}/help-center-freshness-audit)\n- [Comparison with Ferndesk](${BASE}/ferndesk-alternative)\n- [Source code of the Action](${REPO})\n\n## Workflow file\n\n\`\`\`yaml\n${YAML}\`\`\`\n`, 'text/plain; charset=utf-8');
    if (p === '/bot') return send(res, ...simple('en', 'DocsDriftGuard bot', `<p>Our server opens a page only when a visitor enters its address in the free check, or when a customer lists it as their own documentation. It reads robots.txt, sends the user agent <code>DocsDriftGuard/1.0</code> and does not follow links. To block it, add this to your robots.txt:</p><pre><code>User-agent: DocsDriftGuard\nDisallow: /</code></pre><p>Contact: ${mail}</p>`));
    if (p === '/welcome' || p === '/de/welcome') {
      if (rateLimit('welcome', ipOf(req), 30, 3600000)) return send(res, ...simple(lang, de ? 'Bitte später erneut versuchen' : 'Please try again later', '', 429));
      const sub = stripe.checkoutReady() ? await stripe.paidSession(u.searchParams.get('session_id')) : null;
      if (!sub) return send(res, ...simple(lang, de ? 'Bestellung nicht gefunden' : 'Order not found', `<p>${de ? 'Bitte öffnen Sie den Link aus der Bestellung noch einmal oder schreiben Sie an' : 'Please open the link from your order again, or write to'} ${mail}.</p>`, 404));
      if (sub.metadata.installation_id && !await gh.isGone(sub.metadata.installation_id)) { gh.catchUp(sub.metadata.installation_id).catch(() => {}); return send(res, ...done(lang, sub.metadata.github_account)); }
      return send(res, ...simple(lang, de ? 'Danke. Ein Schritt fehlt noch.' : 'Thank you. One step left.', `<p class="lead">${de ? 'Installieren Sie die GitHub App und wählen Sie die Repositories aus, die geprüft werden sollen.' : 'Install the GitHub App and choose the repositories you want to check.'}</p><p><a class="btn" href="${h(gh.installUrl(sign({ sub: sub.id, lang }, 7 * 864e5)))}">${de ? 'GitHub App installieren' : 'Install the GitHub App'}</a></p><p class="fine">${de ? 'Muss in Ihrer Organisation jemand anderes zustimmen? Speichern Sie diese Seite als Lesezeichen und öffnen Sie sie nach der Freigabe erneut.' : 'Does someone else in your organisation have to approve it? Bookmark this page and open it again after the approval.'} <a href="${h(gh.authorizeUrl(sign({ sub: sub.id, lang }, 7 * 864e5)))}">${de ? 'Die App ist schon installiert' : 'The app is already installed'}</a></p>`));
    }
    if (p === '/github/callback') {
      if (rateLimit('cb', ipOf(req), 20, 3600000)) return send(res, ...simple('en', 'Please try again later', '', 429));
      const st = unsign(u.searchParams.get('state')), l = st?.lang === 'de' ? 'de' : 'en', d = l === 'de', inst = u.searchParams.get('installation_id'), code = u.searchParams.get('code');
      if (!inst && u.searchParams.get('setup_action') === 'request') return send(res, ...simple(l, d ? 'Anfrage gesendet' : 'Request sent', `<p class="lead">${d ? 'Ein Admin Ihrer Organisation muss die App freigeben. Öffnen Sie danach die Seite aus Ihrer Bestellung noch einmal.' : 'An admin of your organisation has to approve the app. After that, open the page from your order again.'}</p>`));
      const seen = code && gh.ready() ? await gh.userInstallations(code).catch(() => []) : [], mine = inst ? seen.filter((x) => x.id === inst) : seen;
      if (!mine.length) return send(res, ...simple(l, d ? 'Installation nicht bestätigt' : 'Installation not confirmed', `<p>${d ? 'GitHub hat keine Installation bestätigt. Bitte starten Sie noch einmal über die Seite aus Ihrer Bestellung oder schreiben Sie an' : 'GitHub did not confirm an installation. Please start again from the page of your order, or write to'} ${mail}.</p>`, 400));
      if (mine.length > 1) return send(res, ...simple(l, d ? 'Für welches Konto gilt der Tarif?' : 'Which account is the plan for?', mine.map((x) => `<form method="post" action="${st?.sub ? '/github/connect' : '/checkout'}" style="margin-bottom:12px"><input type="hidden" name="lang" value="${l}"><input type="hidden" name="${st?.sub ? 't' : 'i'}" value="${h(sign({ sub: st?.sub, inst: x.id, account: x.account, lang: l }, 36e5))}"><button class="btn alt">${h(x.account)}</button></form>`).join('')));
      const v = mine[0];
      const linked = st?.sub && await connect(st.sub, v);
      if (linked) return send(res, ...(linked === 'taken' ? taken(l, st.sub, v.account) : done(l, v.account)));
      const plans = await stripe.plans(true), before = [...plans].find(([id, x]) => id !== v.id && x.id !== 'own' && x.account?.toLowerCase() === v.account.toLowerCase());
      if (!plans.has(v.id) && before && await connect(before[1].id, v)) return send(res, ...done(l, v.account)); // installed again: the plan goes on
      if (plans.has(v.id)) { gh.catchUp(v.id).catch(() => {}); return send(res, ...done(l, v.account)); }
      return send(res, ...simple(l, d ? 'Die App ist installiert' : 'The app is installed', `<p class="lead">${d ? `Starten Sie den Tarif, um die Prüfungen für <b>${h(v.account)}</b> einzuschalten.` : `Start the plan to switch on the checks for <b>${h(v.account)}</b>.`}</p><form method="post" action="/checkout"><input type="hidden" name="lang" value="${l}"><input type="hidden" name="i" value="${h(sign({ inst: v.id, account: v.account }))}"><button class="btn">${d ? 'Für 39 € im Monat starten' : 'Start for €39 a month'}</button></form><p class="fine">${d ? 'Zzgl. USt. Für Unternehmen. Monatlich kündbar.' : 'Plus VAT. For businesses. Cancel any month.'}</p>`));
    }
    if (process.env.SETUP_TOKEN && p === `/setup/${process.env.SETUP_TOKEN}` && !gh.ready()) {
      const m = { name: 'Docs Drift Guard', url: BASE, description: 'Finds docs and help center passages that a pull request makes outdated.', public: true, hook_attributes: { url: `${BASE}/github/webhook`, active: true }, redirect_url: `${BASE}/setup/done`, callback_urls: [`${BASE}/github/callback`], request_oauth_on_install: true, default_permissions: { contents: 'read', metadata: 'read', pull_requests: 'write', issues: 'write', checks: 'write' }, default_events: ['pull_request'] };
      return send(res, ...simple('en', 'Create the GitHub App', `<form method="post" action="https://github.com/organizations/decisionmodels/settings/apps/new?state=${h(sign({ setup: 1 }, 36e5))}"><input type="hidden" name="manifest" value="${h(JSON.stringify(m))}"><button class="btn">Continue to GitHub</button></form>`));
    }
    if (p === '/setup/done' && !gh.ready() && unsign(u.searchParams.get('state'), true)?.setup) { setupCode = u.searchParams.get('code'); return send(res, ...simple('en', 'Done', '<p>The app has been created. You can close this tab.</p>')); }
    if (process.env.SETUP_TOKEN && p === `/setup/${process.env.SETUP_TOKEN}/code`) { const c = setupCode; setupCode = null; return json(res, 200, { code: c }); }
  }
  if (req.method === 'POST' && p === '/api/check') {
    const wait = rateLimit('check', ipOf(req), Number(process.env.DEMO_HOURLY_LIMIT || 20), 3600000);
    if (wait) return json(res, 429, { error: 'rate', retry: wait });
    const d = new Date().toISOString().slice(0, 10); if (d !== day) { day = d; dayCount = 0; }
    if (++dayCount > DAILY) return json(res, 503, { error: 'model_busy' });
    try {
      let b; try { b = JSON.parse(await body(req, 300000)); } catch (e) { throw e instanceof InputError ? e : new InputError('bad_request'); }
      const r = await runCheck(b); log('check', { ms: r.ms, checked: r.stats.checked, found: r.passages.filter((x) => x.status !== 'ok').length }); return json(res, 200, r);
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      log('check_rejected', { code: e.code, ...(e.code === 'model_busy' ? { status: e.detail } : {}) });
      return json(res, e.code === 'model_busy' || e.code === 'github_busy' ? 503 : 422, { error: e.code, detail: e.code === 'page' ? e.detail : undefined });
    }
  }
  if (req.method === 'POST' && p === '/checkout') {
    const f = new URLSearchParams((await body(req, 5000)).toString()), l = f.get('lang') === 'de' ? 'de' : 'en';
    if (!hostedOpen()) return go(res, l === 'de' ? '/de/pricing' : '/pricing');
    if (rateLimit('checkout', ipOf(req), 10, 3600000)) return send(res, ...simple(l, l === 'de' ? 'Bitte später erneut versuchen' : 'Please try again later', '', 429));
    const i = unsign(f.get('i'));
    if (i?.inst) { // no second plan for the same account
      const plans = await stripe.plans(true), before = [...plans].find(([, x]) => x.id !== 'own' && x.account?.toLowerCase() === i.account.toLowerCase());
      if (plans.has(i.inst) || (before && await connect(before[1].id, { id: i.inst, account: i.account }) === true)) return send(res, ...done(l, i.account));
    }
    const campaign = Object.fromEntries(['utm_source', 'utm_medium', 'utm_campaign'].filter((k) => f.get(k)).map((k) => [k, f.get(k).slice(0, 60)]));
    return go(res, (await stripe.createCheckout({ lang: l, installation: i?.inst, account: i?.account, campaign })).url);
  }
  if (req.method === 'POST' && p === '/github/connect') {
    const t = unsign(new URLSearchParams((await body(req, 5000)).toString()).get('t')), l = t?.lang === 'de' ? 'de' : 'en';
    const linked = t?.sub && t.inst && await connect(t.sub, { id: t.inst, account: t.account });
    if (linked) return send(res, ...(linked === 'taken' ? taken(l, t.sub, t.account) : done(l, t.account)));
    return send(res, ...simple(l, l === 'de' ? 'Nicht verbunden' : 'Not connected', `<p>${l === 'de' ? 'Der Link ist abgelaufen oder der Tarif gehört schon zu einem anderen Konto. Schreiben Sie an' : 'The link has expired, or the plan already belongs to another account. Write to'} ${mail}.</p>`, 400));
  }
  if (req.method === 'POST' && p === '/github/webhook') {
    const raw = await body(req, 26e6);
    if (!gh.validSignature(raw, req.headers['x-hub-signature-256'])) return json(res, 401, { error: 'signature' });
    return json(res, 202, { result: await gh.onWebhook(req.headers['x-github-event'], JSON.parse(raw)) });
  }
  return send(res, ...simple(lang, de ? 'Seite nicht gefunden' : 'Page not found', `<p><a href="${de ? '/de' : '/'}">${de ? 'Zur Startseite' : 'Go to the home page'}</a></p>`, get ? 404 : 405));
}
const server = http.createServer((req, res) => handle(req, res).catch((e) => {
  if (e instanceof InputError) return json(res, 413, { error: e.code });
  log('error', { name: e.name, at: String(e.stack).split('\n')[1]?.trim().replace(/^at /, '').slice(0, 120) });
  if (!res.headersSent) (req.url.startsWith('/api') || req.url.startsWith('/github/webhook') ? json(res, 500, { error: 'other' }) : send(res, ...simple(req.url.startsWith('/de') ? 'de' : 'en', 'Something went wrong', `<p>Please try again in a moment, or write to ${mail}.</p>`, 500))); else res.end();
}));
server.requestTimeout = 30000;
server.listen(PORT, () => { log('listening', { port: PORT, hosted: hostedOpen() }); gh.startTimers(); });
process.on('SIGTERM', () => { server.close(); setTimeout(() => process.exit(0), 8000).unref(); const t = setInterval(() => { if (!gh.queueSize()) { clearInterval(t); process.exit(0); } }, 200); });
