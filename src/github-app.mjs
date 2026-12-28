import crypto from 'node:crypto';
import { makeGitHub } from '../lib/github.mjs';
import { makeClient } from '../lib/engine.mjs';
import { makeReader } from '../lib/web.mjs';
import { checkPullRequest, weekly, parseConfig, renderComment, renderWeekly, stateOf, gaps, TITLES, ConfigError, APP_MARKER, LABEL } from '../lib/run.mjs';
import * as stripe from './stripe.mjs';
import { log, limited } from './util.mjs';
import { expiringCache } from './cache.mjs';

const { GH_APP_ID, GH_APP_SLUG, GH_CLIENT_ID, GH_CLIENT_SECRET, GH_PRIVATE_KEY_B64, GH_WEBHOOK_SECRET, DM_API_KEY } = process.env;
export const ready = () => Boolean(GH_APP_ID && GH_APP_SLUG && GH_CLIENT_ID && GH_CLIENT_SECRET && GH_PRIVATE_KEY_B64 && GH_WEBHOOK_SECRET);
export const installUrl = (state) => `https://github.com/apps/${GH_APP_SLUG}/installations/new${state ? `?state=${encodeURIComponent(state)}` : ''}`;
// Public pull requests, releases and commits for the free check: a read-only token of our own installation (higher limit), otherwise anonymous.
export async function publicApi() {
  const id = process.env.OWN_INSTALLATION;
  if (ready() && id) try { return makeGitHub({ token: await installationToken(id, { contents: 'read', metadata: 'read', pull_requests: 'read' }) }); } catch (e) { log('public_token_failed', { status: e.status }); }
  return makeGitHub({});
}

const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function jwt() {
  const now = Math.floor(Date.now() / 1000), head = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iat: now - 60, exp: now + 540, iss: GH_APP_ID })}`;
  return `${head}.${crypto.sign('RSA-SHA256', Buffer.from(head), Buffer.from(GH_PRIVATE_KEY_B64, 'base64').toString()).toString('base64url')}`;
}
const tokens = new Map();
async function installationToken(id, permissions) {
  const key = id + (permissions ? ':read' : ''); let t = tokens.get(key);
  if (!t || t.exp < Date.now() + 1800000) {
    const r = await makeGitHub({ token: jwt() }).call(`/app/installations/${id}/access_tokens`, { method: 'POST', body: permissions ? { permissions } : {} });
    t = { token: r.token, exp: Date.parse(r.expires_at) }; tokens.set(key, t);
  }
  return t.token;
}
// True only if GitHub says that the installation no longer exists.
export const isGone = (id) => makeGitHub({ token: jwt() }).call(`/app/installations/${id}`).then(() => false, (e) => e.status === 404);
const forInstallation = async (id) => makeGitHub({ token: await installationToken(id) });

export function validSignature(raw, header) {
  if (!header || !GH_WEBHOOK_SECRET) return false;
  const want = Buffer.from(`sha256=${crypto.createHmac('sha256', GH_WEBHOOK_SECRET).update(raw).digest('hex')}`), got = Buffer.from(header);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

// Only installations the returning user can see on GitHub count. The token is used once and dropped.
export const authorizeUrl = (state) => `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(GH_CLIENT_ID)}&state=${encodeURIComponent(state)}`;
export async function userInstallations(code, fetchImpl = fetch) {
  const r = await fetchImpl('https://github.com/login/oauth/access_token', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify({ client_id: GH_CLIENT_ID, client_secret: GH_CLIENT_SECRET, code }), signal: AbortSignal.timeout(15000) }).then((x) => x.json());
  if (!r.access_token) return [];
  const gh = makeGitHub({ token: r.access_token, fetchImpl }), out = [];
  for (let p = 1; p <= 10; p++) {
    const l = await gh.call(`/user/installations?per_page=100&page=${p}`);
    out.push(...l.installations.filter((i) => !i.suspended_at).map((i) => ({ id: String(i.id), account: i.account.login })));
    if (l.installations.length < 100) break;
  }
  return out;
}

// ---------- jobs: kept in memory, found again by the missing check run after a restart ----------
const queue = new Map(), active = new Set(); let running = 0;
const cache = expiringCache({ ttl: 5.5 * 36e5, max: 3000 }); // public documentation pages, memory only, removed before six hours are over
setInterval(cache.sweep, 60000).unref();
const reader = makeReader();
const client = () => { const c = makeClient({ apiKey: DM_API_KEY, retries: 7 }); return { ...c, ask: (s, q) => limited(() => c.ask(s, q), 1) }; };
export function enqueue(job) { queue.delete(job.key); queue.set(job.key, job); pump(); }
export const queueSize = () => queue.size + running;
function pump() {
  while (running < 2 && queue.size) {
    const job = [...queue.values()].find((j) => !active.has(j.key)); if (!job) return; // one pull request is never checked twice at the same time
    queue.delete(job.key); active.add(job.key); running++;
    job.run().catch((e) => { log('job_failed', { kind: job.kind, error: e.name, status: e.status }); if (job.kind !== 'weekly') return; job.tries = (job.tries || 0) + 1; if (job.tries < 4) setTimeout(() => enqueue(job), 600000 * job.tries).unref(); else if (job.giveUp) enqueue({ kind: 'weekly', key: job.key, run: job.giveUp }); }).finally(() => { active.delete(job.key); running--; pump(); });
  }
}
const configOf = async (gh, o, ref) => parseConfig(await gh.file(o, ref, '.github/docs-drift.yml'));

async function runPull(installation, o, number) {
  const gh = await forInstallation(installation); const c = client(); const t0 = Date.now();
  const pr = await gh.pull(o, number);
  if (pr.state !== 'open') return;
  try {
    const r = await checkPullRequest({ gh, o, number, client: c, config: await configOf(gh, o, pr.base.sha), maxPages: 500, reader, cache });
    const n = r.findings.length, state = stateOf(r), body = renderComment(o, r, APP_MARKER), title = TITLES[state](r);
    // A push during the check has its own job. Only the newest commit writes the comment.
    if ((await gh.pull(o, number)).head.sha === r.sha) await gh.upsertComment(o, number, APP_MARKER, body, !n);
    await gh.check(o, r.sha, state === 'clear' ? 'success' : 'neutral', title[0].toUpperCase() + title.slice(1), body);
    log('pull_checked', { state, findings: n, checked: r.stats.checked, pages: r.pages, tokens: c.usage.inputTokens, ms: Date.now() - t0 });
  } catch (e) {
    await gh.check(o, pr.head.sha, 'neutral', e instanceof ConfigError ? 'Settings could not be read' : 'Check did not finish', e instanceof ConfigError ? `${e.message}\n\nThis pull request was not checked. Correct the file on the base branch, then push again.` : 'Docs Drift Guard could not finish this check. Push again or re-open the pull request to retry.').catch(() => {});
    if (!(e instanceof ConfigError)) throw e;
  }
}
export const pullJob = (installation, o, number) => ({ kind: 'pull', key: `${o.owner}/${o.repo}#${number}`, run: () => runPull(installation, o, number) });

async function repos(gh) {
  const out = [];
  for (let p = 1; p <= 20; p++) { const l = await gh.call(`/installation/repositories?per_page=100&page=${p}`); out.push(...l.repositories.filter((r) => !r.archived && !r.disabled)); if (l.repositories.length < 100) break; }
  return out.map((r) => ({ owner: r.owner.login, repo: r.name, branch: r.default_branch, pushed: r.pushed_at }));
}
const INCOMPLETE = 'check incomplete', REPORT = 'Docs drift report';
const own = (i) => i.user?.login === `${GH_APP_SLUG}[bot]`; // written by our App
const weeklyReport = (gh, o, what, body) => gh.report(o, LABEL, `${REPORT}, ${new Date().toISOString().slice(0, 10)}: ${what}`, body, (i) => own(i) && i.title.startsWith(REPORT) && i.title.endsWith(INCOMPLETE));
const weeklyFailed = async (installation, o) => weeklyReport(await forInstallation(installation), o, INCOMPLETE, 'The documentation was **not checked** this week. We tried four times and could not finish the check, for example because GitHub did not return all files. The next weekly check runs on Monday. Pull requests are checked as usual.');
async function runWeekly(installation, o, branch) {
  const gh = await forInstallation(installation);
  const last = await gh.call(`/repos/${o.owner}/${o.repo}/issues?state=all&labels=${LABEL}&per_page=50`);
  if (last.some((i) => own(i) && i.title.startsWith(REPORT) && Date.parse(i.created_at) > Date.now() - 3 * 864e5)) return; // this week's report exists
  const post = (what, body) => weeklyReport(gh, o, what, body);
  const c = client(); let config;
  try { config = await configOf(gh, o, branch); } catch (e) { if (!(e instanceof ConfigError)) throw e; return post(INCOMPLETE, `The documentation was **not checked** this week.\n\n${e.message}`); }
  const r = await weekly({ gh, o, branch, client: c, config, reader, cache });
  const state = stateOf(r), n = r.findings.length;
  // Reports with findings stay open until somebody closes them. Notices about an incomplete check replace each other.
  // A repository without docs and without settings gets no weekly notice, and a week without product changes needs no report.
  const incomplete = (r.stats.changes > 0 || r.missing.length > 0) && (['unread', 'partial'].includes(state) || (state === 'no-docs' && config.docs.length + config.docsUrls.length > 0));
  if (n || incomplete) await post(n ? `${n} ${n === 1 ? 'passage' : 'passages'} to review${gaps(r) ? ', some parts not checked' : ''}` : INCOMPLETE, renderWeekly(o, r));
  log('weekly_done', { state, findings: r.findings.length, prs: r.prs, pages: r.pages, tokens: c.usage.inputTokens });
}
export async function weeklyAll(only) {
  for (const id of (await stripe.plans(true)).keys()) {
    if (only && id !== only) continue;
    enqueue({ kind: 'weekly', key: `weekly:${id}`, run: async () => { // reading the repository list is retried like the check itself
      const gh = await forInstallation(id), week = Date.now() - 8 * 864e5; // a release can also appear without a push
      for (const r of await repos(gh)) if (Date.parse(r.pushed) > week || (await gh.releases(r, new Date(week).toISOString())).length) enqueue({ kind: 'weekly', key: `weekly:${r.owner}/${r.repo}`, run: () => runWeekly(id, r, r.branch), giveUp: () => weeklyFailed(id, r) });
    } });
  }
}
// Open pull requests without our check run. The first pass after an installation, a new plan or a restart covers all of them,
// later passes only repositories and pull requests with activity in the last two days.
const swept = new Set();
export async function catchUp(only) {
  for (const id of (await stripe.plans()).keys()) {
    if (only && id !== only) continue;
    try {
      const gh = await forInstallation(id), full = Boolean(only) || !swept.has(id), old = (t) => !full && Date.parse(t) < Date.now() - 2 * 864e5;
      for (const r of await repos(gh)) {
        if (old(r.pushed)) continue;
        const open = [];
        for (let p = 1; p <= 20; p++) { const l = await gh.call(`/repos/${r.owner}/${r.repo}/pulls?state=open&sort=updated&direction=desc&per_page=100&page=${p}`); open.push(...l); if (l.length < 100 || old(l.at(-1).updated_at)) break; }
        for (const pr of open) {
          if (pr.draft || old(pr.updated_at)) continue;
          const c = await gh.call(`/repos/${r.owner}/${r.repo}/commits/${pr.head.sha}/check-runs?check_name=${encodeURIComponent('Docs drift')}`);
          if (!c.total_count && !queue.has(`${r.owner}/${r.repo}#${pr.number}`)) enqueue(pullJob(id, r, pr.number));
        }
      }
      swept.add(id);
    } catch (e) { log('catchup_failed', { error: e.name, status: e.status }); }
  }
}
export async function onWebhook(event, p) {
  if ((event === 'installation_repositories' && p.action === 'added') || (event === 'installation' && p.action === 'unsuspend')) { // GitHub always sends these to an App
    const id = String(p.installation?.id || ''); if (!(await stripe.plans()).has(id)) return 'no_plan';
    catchUp(id).catch(() => {}); return 'catch_up';
  }
  if (event !== 'pull_request' || !['opened', 'synchronize', 'reopened', 'ready_for_review'].includes(p.action) || p.pull_request.draft) return 'ignored';
  const id = String(p.installation?.id || '');
  if (!(await stripe.plans()).has(id)) return 'no_plan';
  enqueue(pullJob(id, { owner: p.repository.owner.login, repo: p.repository.name }, p.pull_request.number));
  return 'queued';
}
export function startTimers() {
  if (!ready() || !stripe.checkoutReady()) return;
  let week = '';
  const forget = () => stripe.forgetEnded().then((n) => n && log('links_deleted', { count: n }), (e) => log('forget_failed', { error: e.name }));
  setTimeout(forget, 60000); setInterval(forget, 864e5 / 4).unref(); // DPA: link to the GitHub account goes 30 days after the plan ends
  setTimeout(() => catchUp().catch(() => {}), 20000);
  setInterval(() => catchUp().catch(() => {}), 1800000).unref();
  setInterval(() => { // Monday from 06:00 UTC, or Tuesday if the server was down
    const d = new Date(), day = d.getUTCDay(); if (!(day === 1 && d.getUTCHours() >= 6) && day !== 2) return;
    const w = new Date(d - ((day + 6) % 7) * 864e5).toISOString().slice(0, 10); if (w === week) return; week = w;
    weeklyAll().catch((e) => { week = ''; log('weekly_failed', { error: e.name }); }); // plans could not be read: again in five minutes
  }, 300000).unref();
}
