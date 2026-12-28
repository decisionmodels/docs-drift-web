// Small GitHub client: documentation files, pull request changes, comments, issues, checks.
export class GitHubError extends Error { constructor(m, status) { super(m); this.status = status; } }
export function makeGitHub({ token, api = 'https://api.github.com', fetchImpl = fetch }) {
  async function call(path, { method = 'GET', body, accept = 'application/vnd.github+json', raw = false } = {}) {
    const safe = method === 'GET' || path === '/graphql' || path.endsWith('/graphql'); // reads may be repeated
    for (let i = 0; ; i++) {
      let res;
      try {
        res = await fetchImpl(path.startsWith('http') ? path : api + path, {
          method, signal: AbortSignal.timeout(45000),
          headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), accept, 'x-github-api-version': '2022-11-28', 'user-agent': 'docs-drift-guard', ...(body ? { 'content-type': 'application/json' } : {}) },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        if (res.ok) return res.status === 204 ? null : raw ? await res.text() : await res.json();
      } catch (e) {
        if (safe && i < 3) { await new Promise((r) => setTimeout(r, 1000 * 2 ** i)); continue; }
        throw new GitHubError(`GitHub ${method} ${path.split('?')[0]}: no complete answer (${e.name})`, 0);
      }
      if (res.status >= 500 && safe && i < 3) { await new Promise((r) => setTimeout(r, 1000 * 2 ** i)); continue; }
      const t = await res.text(); let msg = t.slice(0, 200); try { msg = JSON.parse(t).message; } catch {}
      throw new GitHubError(`GitHub ${method} ${path.split('?')[0]}: ${res.status} ${msg}`, res.status);
    }
  }
  const r = (o) => `/repos/${o.owner}/${o.repo}`;
  return {
    call,
    async tree(o, ref) { const t = await call(`${r(o)}/git/trees/${encodeURIComponent(ref)}?recursive=1`); return { truncated: t.truncated, files: t.tree.filter((f) => f.type === 'blob').map((f) => ({ path: f.path, size: f.size, sha: f.sha })) }; },
    async files(o, ref, paths) {
      const out = []; out.failed = []; // paths GitHub answered with an error, not simply missing files
      for (let i = 0; i < paths.length; i += 20) {
        const part = paths.slice(i, i + 20);
        const vars = Object.fromEntries(part.map((p, k) => [`e${k}`, `${ref}:${p}`]));
        const query = `query($o:String!,$r:String!,${part.map((_, k) => `$e${k}:String!`).join(',')}){repository(owner:$o,name:$r){${part.map((_, k) => `f${k}:object(expression:$e${k}){... on Blob{text isBinary}}`).join(' ')}}}`;
        const d = await call(api === 'https://api.github.com' ? '/graphql' : api.replace(/\/v3$/, '/graphql'), { method: 'POST', body: { query, variables: { o: o.owner, r: o.repo, ...vars } } });
        if (!d.data?.repository) throw new GitHubError(d.errors?.[0]?.message || 'Repository not readable', 404);
        const bad = new Set((d.errors || []).map((e) => e.path?.[1])), all = bad.has(undefined);
        part.forEach((p, k) => { const f = d.data.repository[`f${k}`]; if (f && !f.isBinary && typeof f.text === 'string') out.push({ path: p, text: f.text }); else if (bad.has(`f${k}`) || (all && !f)) out.failed.push(p); });
      }
      return out;
    },
    async file(o, ref, path) { // null = the file does not exist; an unreadable file is an error
      const f = await this.files(o, ref, [path]); if (f.failed.length) throw new GitHubError(`${path} could not be read from GitHub`, 0);
      return f[0]?.text ?? null;
    },
    pull: (o, n) => call(`${r(o)}/pulls/${n}`),
    async pullDiff(o, n, missing = []) { // missing collects files whose changes GitHub does not return
      try { return await call(`${r(o)}/pulls/${n}`, { accept: 'application/vnd.github.diff', raw: true }); }
      catch (e) { if (e.status !== 406 && e.status !== 422) throw e; }
      let out = ''; // very large pull request: use the per-file patches
      for (let p = 1; p <= 30; p++) { // GitHub lists at most 3,000 files
        const f = await call(`${r(o)}/pulls/${n}/files?per_page=100&page=${p}`);
        for (const x of f) if (x.patch) out += `diff --git a/${x.filename} b/${x.filename}\n${x.patch}\n`; else if (x.changes) missing.push(x.filename);
        if (f.length < 100) break; if (p === 30) missing.push('files after the first 3,000');
      }
      return out;
    },
    async mergedSince(o, base, since) {
      const out = []; out.more = false;
      for (let p = 1; ; p++) {
        const l = await call(`${r(o)}/pulls?state=closed&base=${encodeURIComponent(base)}&sort=updated&direction=desc&per_page=100&page=${p}`);
        for (const x of l) if (x.merged_at && x.merged_at >= since) out.push(x);
        if (l.length < 100 || l[l.length - 1].updated_at < since) break;
        if (p === 20) { out.more = true; break; }
      }
      return out;
    },
    async releases(o, since) { // newest first; a page without a release of the period ends the list
      const out = []; out.more = false;
      for (let p = 1; ; p++) {
        const l = await call(`${r(o)}/releases?per_page=100&page=${p}`), now = l.filter((x) => !x.draft && x.published_at >= since); out.push(...now);
        if (l.length < 100 || !now.length) break;
        if (p === 10) { out.more = true; break; }
      }
      return out;
    },
    async upsertComment(o, n, marker, body, onlyUpdate = false) {
      for (let p = 1; p <= 10; p++) {
        const l = await call(`${r(o)}/issues/${n}/comments?per_page=100&page=${p}`);
        const mine = l.find((c) => c.body?.startsWith(marker) && c.user?.type === 'Bot');
        if (mine) return call(`${r(o)}/issues/comments/${mine.id}`, { method: 'PATCH', body: { body } });
        if (l.length < 100) break;
      }
      return onlyUpdate ? null : call(`${r(o)}/issues/${n}/comments`, { method: 'POST', body: { body } });
    },
    // Opens a new report. Of the older open ones it closes only those that `closes` selects.
    async report(o, label, title, body, closes) {
      const open = await call(`${r(o)}/issues?state=open&labels=${encodeURIComponent(label)}&per_page=20`);
      const created = await call(`${r(o)}/issues`, { method: 'POST', body: { title, body, labels: [label] } });
      for (const i of open) if (i.user?.type === 'Bot' && !i.pull_request && closes(i)) await call(`${r(o)}/issues/${i.number}`, { method: 'PATCH', body: { state: 'closed', state_reason: 'not_planned' } });
      return created;
    },
    check: (o, sha, conclusion, title, summary) => call(`${r(o)}/check-runs`, { method: 'POST', body: { name: 'Docs drift', head_sha: sha, status: 'completed', conclusion, output: { title, summary: summary.slice(0, 60000) } } }),
  };
}
