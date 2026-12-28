// The complete paid flow against simulated GitHub, Stripe and model servers. No network.
import test from 'node:test'; import assert from 'node:assert/strict'; import crypto from 'node:crypto';
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
Object.assign(process.env, { PORT: '0', BASE_URL: 'https://x.example', STATE_SECRET: 's', DM_API_KEY: 'k', STRIPE_KEY: 'sk', STRIPE_PRICE: 'price_1', GH_APP_ID: '1', GH_APP_SLUG: 'docs-drift-guard', GH_CLIENT_ID: 'cid', GH_CLIENT_SECRET: 'cs', GH_WEBHOOK_SECRET: 'wh', OWN_INSTALLATION: '99', GH_PRIVATE_KEY_B64: Buffer.from(privateKey.export({ type: 'pkcs1', format: 'pem' })).toString('base64') });
const PORT = 38000 + (process.pid % 2000); process.env.PORT = String(PORT);
const real = globalThis.fetch, w = [], sub = { id: 'sub_1', status: 'active', metadata: { app: 'dm-kb-drift' } };
const sub2 = { id: 'sub_2', status: 'active', metadata: { app: 'dm-kb-drift' } }; let down = false, head = 'abc', onDiff = null, labelled = [], gone = [], releases = [];
let verdict = 0.97, prAge = 0, tree = [{ path: 'docs/billing.md', type: 'blob', size: 40 }], issues = [];
let installs = [{ id: 7, account: { login: 'acme' } }], config = null, page = '# Billing\n\nYour trial lasts 14 days.';
const J = (o, status = 200) => new Response(typeof o === 'string' ? o : JSON.stringify(o), { status });
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url), m = o.method || 'GET', b = typeof o.body === 'string' ? o.body : '';
  if (u.hostname === '127.0.0.1') return real(url, o);
  if (m !== 'GET' && u.pathname !== '/graphql' && u.pathname !== '/v1/systemone') w.push([m, u.hostname + u.pathname, b]);
  if (u.hostname === 'api.stripe.com') {
    if (u.pathname.endsWith('/checkout/sessions/cs_live_abcdefghij')) return J({ status: 'complete', metadata: { app: 'dm-kb-drift' }, subscription: sub });
    if (u.pathname.endsWith('/checkout/sessions') && m === 'POST') return J({ url: 'https://checkout.stripe.com/c/pay/x' });
    if (u.pathname.endsWith('/subscriptions/sub_1')) { if (m === 'POST') for (const [k, v] of new URLSearchParams(b)) sub.metadata[k.match(/\[(\w+)\]/)[1]] = v; return J(sub); }
    if (u.pathname.endsWith('/subscriptions/sub_2')) { assert.equal(m, 'GET'); return J(sub2); }
    if (u.pathname.endsWith('/subscriptions')) return J({ data: [sub, sub2], has_more: false });
  }
  if (u.hostname === 'api.decisionmodels.io') { const q = JSON.parse(b).questions; return J({ answers: Object.fromEntries(Object.entries(q).map(([k, x]) => [k, x.criteria?.contradicted ? { choice: 'contradicted', probabilities: { contradicted: verdict, outdated: 0.01, ok: 0.99 - verdict } } : { choice: Object.keys(x.criteria)[0], probabilities: {} }])) }); }
  const p = u.pathname;
  if (p === '/login/oauth/access_token') return J(JSON.parse(b).code === 'good' ? { access_token: 't' } : { error: 'bad' });
  if (p === '/user/installations') return J({ installations: installs });
  if (o.headers?.authorization?.startsWith('Basic')) return J({ message: 'Bad credentials' }, 401);
  if (/^\/app\/installations\/\d+$/.test(p)) return gone.includes(p.split('/').at(-1)) ? J({ message: 'Not Found' }, 404) : J({ id: 1 });
  if (p.endsWith('/access_tokens')) return J({ token: /"permissions"/.test(b) ? 'public-read' : 'it', expires_at: new Date(Date.now() + 36e5).toISOString() });
  if (p === '/installation/repositories') return J({ repositories: [{ name: 'app', owner: { login: 'acme' }, default_branch: 'main', pushed_at: new Date(Date.now() - prAge).toISOString() }] });
  if (p === '/graphql' && down) return J({ data: { repository: { f0: null } }, errors: [{ message: 'temporary', path: ['repository', 'f0'] }] });
  if (p === '/graphql') { const v = JSON.parse(b).variables; return J({ data: { repository: Object.fromEntries(Object.entries(v).filter(([k]) => /^e\d/.test(k)).map(([k, e]) => { const text = e.endsWith('docs-drift.yml') ? config : page; return [k.replace('e', 'f'), text === null ? null : { text, isBinary: false }]; })) } }); }
  const pr = { number: 3, state: 'open', draft: false, updated_at: new Date(Date.now() - prAge).toISOString(), merged_at: new Date().toISOString(), title: 'Shorter trial', body: '', html_url: 'https://github.com/acme/app/pull/3', head: { sha: head, repo: { full_name: 'acme/app' } }, base: { sha: 'def', ref: 'main', repo: { full_name: 'acme/app' } } };
  if (/\/pulls\/3$/.test(p)) { if (/diff/.test(o.headers?.accept || '')) onDiff?.(); }
  if (/\/pulls\/3$/.test(p)) return /diff/.test(o.headers?.accept || '') ? J('diff --git a/src/t.js b/src/t.js\n@@ -1 +1 @@\n-trialDays = 14\n+trialDays = 7') : J(pr);
  if (/\/pulls$/.test(p)) return J([pr]);
  if (/\/git\/trees\//.test(p)) return J({ tree });
  if (/\/issues$/.test(p) && m === 'GET') return J(u.searchParams.get('state') === 'open' ? issues : labelled);
  if (/\/releases$/.test(p)) return J(releases);
  if (/check-runs$/.test(p)) return J(m === 'GET' ? { total_count: 0 } : { id: 1 });
  return J(m === 'GET' ? [] : { id: 9, number: 9 });
};
const until = async (f) => { for (let i = 0; i < 150; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 20)); } assert.fail(`timeout, writes: ${w.map((x) => x[1])}`); };
const at = (path, o) => real(`http://127.0.0.1:${PORT}${path}`, { redirect: 'manual', ...o });
const form = (o) => ({ method: 'POST', body: new URLSearchParams(o) });
const did = (part) => w.filter((x) => x[1].endsWith(part));
await import('../src/server.mjs'); await new Promise((r) => setTimeout(r, 100));
const gh = await import('../src/github-app.mjs'); const { sign } = await import('../src/util.mjs');
const hook = (raw, secret = 'wh', type = 'pull_request') => at('/github/webhook', { method: 'POST', body: raw, headers: { 'x-github-event': type, 'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}` } });
const event = JSON.stringify({ action: 'synchronize', installation: { id: 7 }, repository: { name: 'app', owner: { login: 'acme' } }, pull_request: { number: 3, draft: false } });

test('free check reads a public pull request with our read-only token', async () => {
  const r = await at('/api/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ change: 'https://github.com/acme/app/pull/3', docs: 'Your trial lasts 14 days.' }) });
  assert.equal(r.status, 200); assert.equal((await r.json()).passages[0].status, 'contradicted'); assert.match(did('/installations/99/access_tokens')[0][2], /"contents":"read"/);
});
test('pricing leads to Stripe in one click', async () => {
  assert.match(await (await at('/pricing')).text(), /Start for €39 a month/);
  const r = await at('/checkout', form({ lang: 'de', utm_source: 'x' })); assert.equal(r.status, 303); assert.equal(r.headers.get('location'), 'https://checkout.stripe.com/c/pay/x');
  const q = new URLSearchParams(did('/checkout/sessions')[0][2]); assert.equal(q.get('metadata[utm_source]'), 'x'); assert.equal(q.get('automatic_tax[enabled]'), 'true'); assert.equal(q.get('adaptive_pricing[enabled]'), 'false'); assert.match(q.get('success_url'), /\/de\/welcome/);
});
test('no checks without a plan, no checks with a wrong signature', async () => {
  assert.deepEqual(await (await hook(event)).json(), { result: 'no_plan' }); assert.equal((await hook(event, 'other')).status, 401);
});
let connectUrl;
test('after payment: install link, or connect an app an admin has approved', async () => {
  const html = await (await at('/welcome?session_id=cs_live_abcdefghij')).text();
  assert.match(html, /github\.com\/apps\/docs-drift-guard\/installations\/new\?state=/); connectUrl = html.match(/login\/oauth\/authorize\?client_id=cid&amp;state=([^"]+)/)[1];
  assert.equal((await at('/welcome?session_id=cs_live_unknown0000')).status, 404);
});
test('a foreign or unknown installation is refused', async () => {
  assert.equal((await at(`/github/callback?code=bad&installation_id=7&state=${connectUrl}`)).status, 400);
  assert.equal((await at(`/github/callback?code=good&installation_id=8&state=${connectUrl}`)).status, 400);
  assert.equal((await at('/github/connect', form({ t: 'x.y' }))).status, 400); assert.equal(sub.metadata.installation_id, undefined);
});
test('installed from GitHub or the Marketplace without an order: the page offers the plan', async () => {
  for (const q of ['code=good&installation_id=7&setup_action=install', 'code=good']) {
    const r = await at(`/github/callback?${q}`), html = await r.text(); assert.equal(r.status, 200); assert.match(html, /The app is installed/); assert.match(html, /<b>acme<\/b>/);
    const n = did('/checkout/sessions').length, c = await at('/checkout', form({ lang: 'en', i: html.match(/name="i" value="([^"]+)"/)[1] })); assert.equal(c.status, 303);
    assert.equal(new URLSearchParams(did('/checkout/sessions')[n][2]).get('subscription_data[metadata][installation_id]'), '7');
  }
});
test('several accounts: the customer chooses, then open pull requests are checked at once, old ones too', async () => {
  prAge = 40 * 864e5;
  installs = [{ id: 7, account: { login: 'acme' } }, { id: 8, account: { login: 'other' } }];
  const html = await (await at(`/github/callback?code=good&state=${connectUrl}`)).text(); assert.match(html, /Which account/);
  const t = [...html.matchAll(/name="t" value="([^"]+)"/g)].map((m) => m[1]); assert.equal(t.length, 2);
  assert.match(await (await at('/github/connect', form({ t: t[0] }))).text(), /You are all set/); assert.equal(sub.metadata.installation_id, '7'); assert.equal(sub.metadata.github_account, 'acme');
  assert.equal((await at('/github/connect', form({ t: t[1] }))).status, 400); assert.equal(sub.metadata.installation_id, '7');
  await until(() => did('/repos/acme/app/check-runs').length);
  const c = JSON.parse(did('/issues/3/comments')[0][2]).body; assert.match(c, /1 passage looks out of date/); assert.match(c, /docs\/billing\.md:3/);
  const run = JSON.parse(did('/check-runs')[0][2]); assert.equal(run.conclusion, 'neutral'); assert.equal(run.head_sha, 'abc'); prAge = 0;
});
test('a connected account cannot buy twice', async () => {
  const n = did('/checkout/sessions').length; assert.match(await (await at('/checkout', form({ i: sign({ inst: '7', account: 'acme' }) }))).text(), /You are all set/); assert.equal(did('/checkout/sessions').length, n);
});
test('a second paid plan is not linked to an account that already has one', async () => {
  installs = [{ id: 7, account: { login: 'acme' } }]; const t = sign({ sub: 'sub_2', inst: '7', account: 'acme', lang: 'en' });
  for (const r of [await at('/github/connect', form({ t })), await at(`/github/callback?code=good&state=${sign({ sub: 'sub_2', lang: 'en' })}`)]) { assert.equal(r.status, 409); assert.match(await r.text(), /already has a plan[\s\S]*refund/); }
  assert.equal(sub2.metadata.installation_id, undefined);
});
test('installed again after an uninstall: the plan moves to the new installation without a payment', async () => {
  const n = did('/checkout/sessions').length; installs = [{ id: 17, account: { login: 'Acme' } }];
  let html = await (await at('/github/callback?code=good&installation_id=17')).text(); assert.match(html, /The app is installed/); assert.equal(sub.metadata.installation_id, '7'); // the old installation still exists
  gone = ['7']; assert.match(await (await at('/welcome?session_id=cs_live_abcdefghij')).text(), /One step left/);
  html = await (await at('/github/callback?code=good&installation_id=17')).text(); assert.match(html, /You are all set/); assert.equal(sub.metadata.installation_id, '17'); assert.equal(did('/checkout/sessions').length, n);
  sub.metadata.installation_id = '7'; assert.match(await (await at('/checkout', form({ i: sign({ inst: '17', account: 'Acme' }) }))).text(), /You are all set/); assert.equal(sub.metadata.installation_id, '17'); assert.equal(did('/checkout/sessions').length, n);
  gone = []; sub.metadata.installation_id = '7'; sub.metadata.github_account = 'acme'; installs = [{ id: 7, account: { login: 'acme' } }]; await (await import('../src/stripe.mjs')).plans(true); await until(() => gh.queueSize() === 0);
});
test('a push during a check: one job at a time, only the newest commit writes the comment', async () => {
  w.length = 0; let pushed = false; onDiff = () => { if (!pushed) { pushed = true; head = 'new'; hook(event); } };
  await hook(event); await until(() => did('/check-runs').length === 2 && gh.queueSize() === 0); onDiff = null; head = 'abc';
  assert.deepEqual(did('/check-runs').map((x) => JSON.parse(x[2]).head_sha), ['abc', 'new']); const c = did('/issues/3/comments'); assert.equal(c.length, 1); assert.match(JSON.parse(c[0][2]).body, /blob\/new\/docs/);
});
test('a repository added later: its open pull requests are checked at once, old ones too', async () => {
  w.length = 0; prAge = 40 * 864e5; const raw = JSON.stringify({ action: 'added', installation: { id: 7 }, repositories_added: [{ name: 'app' }] });
  assert.deepEqual(await (await hook(raw, 'wh', 'installation_repositories')).json(), { result: 'catch_up' }); await until(() => did('/repos/acme/app/check-runs').length && gh.queueSize() === 0); prAge = 0;
  assert.deepEqual(await (await hook(raw.replace('"id":7', '"id":555'), 'wh', 'installation_repositories')).json(), { result: 'no_plan' });
});
test('Terms, section 7: a failed payment pauses the checks, they go on when it has been made', async () => {
  const { plans } = await import('../src/stripe.mjs'); assert.match(await (await at('/terms')).text(), /If a payment fails, the checks pause until it has been made/);
  sub.status = 'past_due'; await plans(true); assert.deepEqual(await (await hook(event)).json(), { result: 'no_plan' });
  sub.status = 'active'; await plans(true); assert.deepEqual(await (await hook(event)).json(), { result: 'queued' }); await until(() => gh.queueSize() === 0);
});
test('webhook checks a push; broken settings are named and not checked', async () => {
  config = 'doc: x'; w.length = 0; assert.deepEqual(await (await hook(event)).json(), { result: 'queued' });
  await until(() => did('/check-runs').length); const run = JSON.parse(did('/check-runs')[0][2]);
  assert.equal(run.output.title, 'Settings could not be read'); assert.match(run.output.summary, /unknown setting "doc" in line 1/); assert.equal(did('/comments').length, 0); config = null;
});
test('weekly report becomes an issue', async () => {
  const now = new Date().toISOString(); labelled = [{ title: 'Rewrite the billing page', user: { type: 'User', login: 'ann' }, created_at: now }, { title: 'Docs drift report, by another tool', user: { type: 'Bot', login: 'other[bot]' }, created_at: now }]; // an issue of a person does not replace the report
  w.length = 0; await gh.weeklyAll(); await until(() => did('/repos/acme/app/issues').length);
  const i = JSON.parse(did('/repos/acme/app/issues')[0][2]); assert.match(i.title, /1 passage to review/); assert.deepEqual(i.labels, ['docs-drift']); assert.match(i.body, /#3/);
  labelled = [{ title: i.title, user: { type: 'Bot', login: 'docs-drift-guard[bot]' }, created_at: now }]; w.length = 0; await gh.weeklyAll(); await until(() => gh.queueSize() === 0); assert.equal(did('/issues').length, 0); labelled = [];
});
test('an incomplete weekly check says so and leaves the older report open', async () => {
  issues = [{ number: 41, title: 'Docs drift report, 2026-12-21: 2 passages to review', user: { type: 'Bot', login: 'docs-drift-guard[bot]' }, created_at: '2026-12-21' }, { number: 42, title: 'Docs drift report, 2026-12-14: check incomplete', user: { type: 'Bot', login: 'docs-drift-guard[bot]' }, created_at: '2026-12-14' }];
  verdict = 0.02; tree = Array.from({ length: 501 }, (_, i) => ({ path: `docs/p${i}.md`, type: 'blob', size: 40 })); w.length = 0;
  await gh.weeklyAll(); await until(() => w.some((x) => x[1].endsWith('/issues/42')) && did('/repos/acme/app/issues').length);
  const i = JSON.parse(did('/repos/acme/app/issues')[0][2]); assert.match(i.title, /check incomplete$/); assert.match(i.body, /1 page was over the page limit/); assert.ok(!w.some((x) => x[1].endsWith('/issues/41')));
});
test('a week without findings writes nothing and closes nothing', async () => {
  tree = tree.slice(0, 300); w.length = 0; await gh.weeklyAll(); await until(() => gh.queueSize() === 0); assert.deepEqual(w.filter((x) => /issues/.test(x[1])), []);
});
test('weekly: a quiet repository is checked only if it has a new release', async () => {
  const [v, t] = [verdict, tree]; verdict = 0.97; tree = [{ path: 'docs/billing.md', type: 'blob', size: 40 }]; prAge = 30 * 864e5; w.length = 0;
  await gh.weeklyAll(); await until(() => gh.queueSize() === 0); assert.equal(did('/issues').length, 0);
  releases = [{ name: 'v2', published_at: new Date().toISOString(), html_url: 'https://github.com/acme/app/releases/v2', body: '- The trial now lasts 7 days.' }];
  await gh.weeklyAll(); await until(() => did('/repos/acme/app/issues').length); assert.match(JSON.parse(did('/repos/acme/app/issues')[0][2]).title, /1 passage to review/);
  verdict = v; tree = t; prAge = 0; releases = [];
});
test('broken settings in the weekly run are named', async () => {
  config = 'threshold: 60'; w.length = 0; await gh.weeklyAll(); await until(() => did('/repos/acme/app/issues').length); assert.match(did('/repos/acme/app/issues')[0][2], /between 0 and 1/); config = null;
});
test('a weekly check that fails four times is reported', async () => {
  const later = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => later(f, ms >= 600000 ? 1 : ms, ...a); down = true; w.length = 0;
  await gh.weeklyAll(); await until(() => did('/repos/acme/app/issues').length); globalThis.setTimeout = later; down = false;
  const i = JSON.parse(did('/repos/acme/app/issues')[0][2]); assert.match(i.title, /check incomplete$/); assert.match(i.body, /not checked[\s\S]*four times/);
});
test('a cancelled plan stops the checks', async () => {
  sub.status = 'canceled'; await (await import('../src/stripe.mjs')).plans(true); assert.deepEqual(await (await hook(event)).json(), { result: 'no_plan' });
  setTimeout(() => process.exit(), 50).unref();
});
