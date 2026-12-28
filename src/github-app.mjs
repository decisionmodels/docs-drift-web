import crypto from 'node:crypto';
import { makeGitHub } from '../lib/github.mjs';
import { makeClient } from '../lib/engine.mjs';
import { makeReader } from '../lib/web.mjs';
import { checkPullRequest, weekly, parseConfig, renderComment, renderWeekly, MARKER, LABEL } from '../lib/run.mjs';
import * as stripe from './stripe.mjs';
import { log, limited } from './util.mjs';

const { GH_APP_ID, GH_APP_SLUG, GH_CLIENT_ID, GH_CLIENT_SECRET, GH_PRIVATE_KEY_B64, GH_WEBHOOK_SECRET, DM_API_KEY } = process.env;
export const ready = () => Boolean(GH_APP_ID && GH_APP_SLUG && GH_CLIENT_ID && GH_CLIENT_SECRET && GH_PRIVATE_KEY_B64 && GH_WEBHOOK_SECRET);
export const installUrl = (state) => `https://github.com/apps/${GH_APP_SLUG}/installations/new${state ? `?state=${encodeURIComponent(state)}` : ''}`;
export const publicApi = () => makeGitHub({ fetchImpl: (u, o) => fetch(u, { ...o, headers: { ...o.headers, ...(ready() ? { authorization: `Basic ${Buffer.from(`${GH_CLIENT_ID}:${GH_CLIENT_SECRET}`).toString('base64')}` } : {}) } }) });

const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function jwt() {
  const now = Math.floor(Date.now() / 1000), head = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iat: now - 60, exp: now + 540, iss: GH_APP_ID })}`;
  return `${head}.${crypto.sign('RSA-SHA256', Buffer.from(head), Buffer.from(GH_PRIVATE_KEY_B64, 'base64').toString()).toString('base64url')}`;
}
const tokens = new Map();
async function forInstallation(id) {
  let t = tokens.get(id);
  if (!t || t.exp < Date.now() + 300000) {
    const r = await makeGitHub({ token: jwt() }).call(`/app/installations/${id}/access_tokens`, { method: 'POST', body: {} });
    t = { token: r.token, exp: Date.parse(r.expires_at) }; tokens.set(id, t);
  }
  return makeGitHub({ token: t.token });
}

export function validSignature(raw, header) {
  if (!header || !GH_WEBHOOK_SECRET) return false;
  const want = Buffer.from(`sha256=${crypto.createHmac('sha256', GH_WEBHOOK_SECRET).update(raw).digest('hex')}`), got = Buffer.from(header);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

// The user who comes back from GitHub must be able to see the installation. The token is used once and dropped.
export async function verifyInstallation(code, installationId) {
  const r = await fetch('https://github.com/login/oauth/access_token', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify({ client_id: GH_CLIENT_ID, client_secret: GH_CLIENT_SECRET, code }), signal: AbortSignal.timeout(15000) }).then((x) => x.json());
  if (!r.access_token) return null;
  const gh = makeGitHub({ token: r.access_token });
  for (let p = 1; p <= 10; p++) {
    const l = await gh.call(`/user/installations?per_page=100&page=${p}`);
    const hit = l.installations.find((i) => String(i.id) === String(installationId));
    if (hit) return { id: String(hit.id), account: hit.account.login };
    if (l.installations.length < 100) break;
  }
  return null;
}

// ---------- jobs: kept in memory, found again by the missing check run after a restart ----------
const queue = new Map(); let running = 0;
const pages = new Map(); // public documentation pages, at most 6 hours, memory only
const cache = { get: (u) => { const e = pages.get(u); return e && e.at > Date.now() - 216e5 ? e.p : null; }, set: (u, p) => { if (pages.size > 3000) pages.delete(pages.keys().next().value); pages.set(u, { at: Date.now(), p }); } };
const reader = makeReader();
const client = () => { const c = makeClient({ apiKey: DM_API_KEY, retries: 7 }); return { ...c, ask: (s, q) => limited(() => c.ask(s, q), 1) }; };
export function enqueue(job) { queue.delete(job.key); queue.set(job.key, job); pump(); }
export const queueSize = () => queue.size + running;
function pump() {
  while (running < 2 && queue.size) {
    const [key, job] = queue.entries().next().value; queue.delete(key); running++;
    job.run().catch((e) => log('job_failed', { kind: job.kind, error: e.name, status: e.status })).finally(() => { running--; pump(); });
  }
}
const configOf = async (gh, o, ref) => parseConfig(await gh.file(o, ref, '.github/docs-drift.yml').catch(() => ''));

async function runPull(installation, o, number) {
  const gh = await forInstallation(installation); const c = client(); const t0 = Date.now();
  const pr = await gh.pull(o, number);
  if (pr.state !== 'open') return;
  try {
    const r = await checkPullRequest({ gh, o, number, client: c, config: await configOf(gh, o, pr.base.sha), maxPages: 500, reader, cache });
    const n = r.findings.length, body = renderComment(o, r);
    await gh.upsertComment(o, number, MARKER, body, !n);
    await gh.check(o, r.sha, n ? 'neutral' : 'success', r.onlyDocs ? 'No product change to compare' : n ? `${n} ${n === 1 ? 'passage looks' : 'passages look'} out of date` : r.pages ? 'Docs match this change' : 'No documentation found', r.pages ? body : 'No documentation files were found. Add `docs` or `docs-urls` to `.github/docs-drift.yml`.');
    log('pull_checked', { findings: n, checked: r.stats.checked, pages: r.pages, tokens: c.usage.inputTokens, ms: Date.now() - t0 });
  } catch (e) {
    await gh.check(o, pr.head.sha, 'neutral', 'Check did not finish', 'Docs Drift Guard could not finish this check. Push again or re-open the pull request to retry.').catch(() => {});
    throw e;
  }
}
export const pullJob = (installation, o, number) => ({ kind: 'pull', key: `${o.owner}/${o.repo}#${number}`, run: () => runPull(installation, o, number) });

async function repos(gh) {
  const out = [];
  for (let p = 1; p <= 20; p++) { const l = await gh.call(`/installation/repositories?per_page=100&page=${p}`); out.push(...l.repositories.filter((r) => !r.archived && !r.disabled)); if (l.repositories.length < 100) break; }
  return out.map((r) => ({ owner: r.owner.login, repo: r.name, branch: r.default_branch, pushed: r.pushed_at }));
}
async function runWeekly(installation, o, branch) {
  const gh = await forInstallation(installation);
  const last = await gh.call(`/repos/${o.owner}/${o.repo}/issues?state=all&labels=${LABEL}&per_page=1`).catch(() => []);
  if (last[0] && Date.parse(last[0].created_at) > Date.now() - 3 * 864e5) return;
  const c = client();
  const r = await weekly({ gh, o, branch, client: c, config: await configOf(gh, o, branch), reader, cache });
  await gh.replaceIssue(o, LABEL, `Docs drift report, ${new Date().toISOString().slice(0, 10)}: ${r.findings.length} ${r.findings.length === 1 ? 'passage' : 'passages'} to review`, r.findings.length ? renderWeekly(o, r) : null);
  log('weekly_done', { findings: r.findings.length, prs: r.prs, pages: r.pages, tokens: c.usage.inputTokens });
}
export async function weeklyAll(only) {
  for (const id of (await stripe.plans(true)).keys()) {
    if (only && id !== only) continue;
    try { for (const r of await repos(await forInstallation(id))) if (Date.parse(r.pushed) > Date.now() - 8 * 864e5) enqueue({ kind: 'weekly', key: `weekly:${r.owner}/${r.repo}`, run: () => runWeekly(id, r, r.branch) }); }
    catch (e) { log('weekly_failed', { error: e.name, status: e.status }); }
  }
}
// Open pull requests without our check run: after an installation, a new plan or a restart.
export async function catchUp(only) {
  for (const id of (await stripe.plans()).keys()) {
    if (only && id !== only) continue;
    try {
      const gh = await forInstallation(id);
      for (const r of await repos(gh)) {
        if (Date.parse(r.pushed) < Date.now() - 2 * 864e5) continue;
        for (const pr of await gh.call(`/repos/${r.owner}/${r.repo}/pulls?state=open&sort=updated&direction=desc&per_page=10`)) {
          if (pr.draft || Date.parse(pr.updated_at) < Date.now() - 2 * 864e5) continue;
          const c = await gh.call(`/repos/${r.owner}/${r.repo}/commits/${pr.head.sha}/check-runs?check_name=${encodeURIComponent('Docs drift')}`);
          if (!c.total_count && !queue.has(`${r.owner}/${r.repo}#${pr.number}`)) enqueue(pullJob(id, r, pr.number));
        }
      }
    } catch (e) { log('catchup_failed', { error: e.name, status: e.status }); }
  }
}
export async function onWebhook(event, p) {
  if (event !== 'pull_request' || !['opened', 'synchronize', 'reopened', 'ready_for_review'].includes(p.action) || p.pull_request.draft) return 'ignored';
  const id = String(p.installation?.id || '');
  if (!(await stripe.plans()).has(id)) return 'no_plan';
  enqueue(pullJob(id, { owner: p.repository.owner.login, repo: p.repository.name }, p.pull_request.number));
  return 'queued';
}
export function startTimers() {
  if (!ready() || !stripe.checkoutReady()) return;
  let week = '';
  setTimeout(() => catchUp().catch(() => {}), 20000);
  setInterval(() => catchUp().catch(() => {}), 1800000).unref();
  setInterval(() => { // Monday from 06:00 UTC, or Tuesday if the server was down
    const d = new Date(), day = d.getUTCDay(); if (!(day === 1 && d.getUTCHours() >= 6) && day !== 2) return;
    const w = new Date(d - ((day + 6) % 7) * 864e5).toISOString().slice(0, 10); if (w === week) return; week = w;
    weeklyAll().catch((e) => log('weekly_failed', { error: e.name }));
  }, 300000).unref();
}
