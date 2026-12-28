import test from 'node:test'; import assert from 'node:assert/strict';
import { expiringCache } from '../src/cache.mjs'; import { forgetEnded } from '../src/stripe.mjs';
test('cached pages are removed when their time is over, also without another read', () => {
  let t = 0; const c = expiringCache({ ttl: 1000, max: 2, now: () => t });
  c.set('a', 1); t = 999; assert.equal(c.get('a'), 1); c.sweep(); assert.equal(c.size, 1);
  t = 1000; c.sweep(); assert.equal(c.size, 0);
  c.set('a', 1); t = 2000; assert.equal(c.get('a'), null); assert.equal(c.size, 0);
  c.set('a', 1); c.set('b', 2); c.set('a', 3); assert.equal(c.get('b'), 2); c.set('c', 4); assert.equal(c.size, 2); assert.equal(c.get('b'), null); assert.equal(c.get('a'), 3);
});
test('the GitHub link is deleted 30 days after a plan ended, and only then', async () => {
  const now = Date.UTC(2027, 1, 28), day = 86400, at = now / 1000, posts = [];
  const meta = { app: 'dm-kb-drift', installation_id: '7', github_account: 'acme' };
  const subs = [{ id: 'old', ended_at: at - 30 * day, metadata: meta }, { id: 'new', ended_at: at - 29 * day, metadata: meta }, { id: 'done', ended_at: at - 90 * day, metadata: { app: 'dm-kb-drift' } }];
  const api = async (m, path, p) => { if (m === 'POST') { posts.push([path, p]); return {}; } if (path === 'subscriptions') { assert.equal(p.status, 'canceled'); return { data: subs }; } return { data: [{ id: `cs_${p.subscription}`, metadata: meta }] }; };
  assert.equal(await forgetEnded(now, api), 1);
  assert.deepEqual(posts.map((x) => x[0]), ['checkout/sessions/cs_old', 'subscriptions/old']);
  for (const [, p] of posts) assert.deepEqual(p.metadata, { installation_id: '', github_account: '' });
});
