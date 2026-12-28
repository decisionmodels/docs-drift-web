// Stripe is the only record of who has a plan. The GitHub installation id is stored as subscription metadata.
const { STRIPE_KEY, STRIPE_PRICE, STRIPE_PORTAL_URL = '', OWN_INSTALLATION = '', BASE_URL = 'http://localhost:3000' } = process.env;
export const portalUrl = STRIPE_PORTAL_URL;
export const checkoutReady = () => Boolean(STRIPE_KEY && STRIPE_PRICE);

function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) { const key = prefix ? `${prefix}[${k}]` : k; if (v && typeof v === 'object') form(v, key, out); else if (v !== undefined) out.append(key, String(v)); }
  return out;
}
async function call(method, path, params) {
  const q = params ? form(params) : null;
  const res = await fetch(`https://api.stripe.com/v1/${path}${method === 'GET' && q ? `?${q}` : ''}`, {
    method, signal: AbortSignal.timeout(20000),
    headers: { authorization: `Bearer ${STRIPE_KEY}`, ...(method === 'POST' ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
    ...(method === 'POST' ? { body: q?.toString() || '' } : {}),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`stripe ${path.split('/')[0]} ${res.status} ${body.error?.code || body.error?.type}`);
  return body;
}

export const TERMS_VERSION = '1.0';
export function createCheckout({ lang, installation, account, campaign }) {
  const de = lang === 'de';
  const meta = { app: 'dm-kb-drift', terms: TERMS_VERSION, ...(installation ? { installation_id: installation, github_account: account } : {}), ...campaign };
  return call('POST', 'checkout/sessions', {
    mode: 'subscription', locale: de ? 'de' : 'auto',
    line_items: [{ price: STRIPE_PRICE, quantity: 1 }],
    adaptive_pricing: { enabled: false }, // the price is quoted and invoiced in euros
    automatic_tax: { enabled: true }, tax_id_collection: { enabled: true }, billing_address_collection: 'required',
    custom_fields: [{ key: 'business', type: 'dropdown', label: { type: 'custom', custom: de ? 'Kauf als Unternehmen' : 'Business purchase' }, dropdown: { options: [{ value: 'yes', label: de ? 'Ja, für mein Unternehmen, meine Organisation' : 'Yes, for my company or organisation' }] } }],
    custom_text: { submit: { message: de ? `Mit dem Abonnieren akzeptieren Sie die [Bedingungen](${BASE_URL}/de/terms) und den [AV-Vertrag](${BASE_URL}/de/dpa). Monatlich kündbar.` : `By subscribing you accept the [Terms](${BASE_URL}/terms) and the [Data Processing Agreement](${BASE_URL}/dpa). Cancel any month.` } },
    success_url: `${BASE_URL}${de ? '/de' : ''}/welcome?session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${BASE_URL}${de ? '/de' : ''}/pricing`,
    metadata: meta, subscription_data: { metadata: meta },
  });
}
export async function paidSession(id) {
  if (!/^cs_(live|test)_[A-Za-z0-9]{10,200}$/.test(id || '')) return null;
  const s = await call('GET', `checkout/sessions/${id}`, { expand: ['subscription'] }).catch(() => null);
  if (!s || s.metadata?.app !== 'dm-kb-drift' || s.status !== 'complete' || !s.subscription) return null;
  return s.subscription;
}
export const getSubscription = (id) => call('GET', `subscriptions/${id}`);

let cache = { at: 0, map: new Map() };
export const LIVE = new Set(['active', 'trialing', 'past_due']); // past_due: Stripe still tries to charge the card, the checks go on until the plan ends
export async function plans(fresh = false) { // installation id -> subscription
  if (!checkoutReady()) return new Map();
  if (!fresh && Date.now() - cache.at < 300000) return cache.map;
  const map = new Map(); let after;
  do {
    const l = await call('GET', 'subscriptions', { price: STRIPE_PRICE, status: 'all', limit: 100, starting_after: after });
    for (const s of l.data) if (LIVE.has(s.status) && s.metadata.installation_id) map.set(s.metadata.installation_id, { id: s.id, account: s.metadata.github_account });
    after = l.has_more ? l.data.at(-1).id : null;
  } while (after);
  if (OWN_INSTALLATION) map.set(OWN_INSTALLATION, { id: 'own', account: 'decisionmodels' }); // our own public example repository
  cache = { at: Date.now(), map };
  return map;
}
export async function bind(subId, installation, account) {
  const s = await call('POST', `subscriptions/${subId}`, { metadata: { installation_id: installation, github_account: account } });
  cache.at = 0;
  return s;
}
// Removes the link to the GitHub account from plans that ended 30 days ago, from the subscription and its checkout session.
export async function forgetEnded(now = Date.now(), api = call) {
  let after, done = 0;
  do {
    const l = await api('GET', 'subscriptions', { price: STRIPE_PRICE, status: 'canceled', limit: 100, starting_after: after });
    for (const s of l.data) {
      if (!s.metadata.installation_id && !s.metadata.github_account) continue;
      if (!s.ended_at || s.ended_at * 1000 > now - 29.5 * 864e5) continue;
      const empty = { metadata: { installation_id: '', github_account: '' } };
      for (const c of (await api('GET', 'checkout/sessions', { subscription: s.id, limit: 10 })).data) if (c.metadata?.installation_id) await api('POST', `checkout/sessions/${c.id}`, empty);
      await api('POST', `subscriptions/${s.id}`, empty); done++;
    }
    after = l.has_more ? l.data.at(-1).id : null;
  } while (after);
  return done;
}
