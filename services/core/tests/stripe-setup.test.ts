import { describe, expect, it } from 'vitest';
import { StripeError, type FormValue, type StripeClient } from '../src/billing/stripe.js';
import { COUPON_ID, PRODUCT_ID, setupStripe, TRIAL_LOOKUP, WEBHOOK_EVENTS, WEBHOOK_URL, workerSecrets, YEARLY_LOOKUP } from '../scripts/stripe-setup.js';

interface Call {
  method: 'GET' | 'POST';
  path: string;
  params?: Record<string, FormValue>;
  key?: string;
}

/** Faux compte Stripe en mémoire : retient ce qui est créé, comme l'API. */
function fakeStripe(accountId = 'acct_bon') {
  const calls: Call[] = [];
  const objects = new Map<string, Record<string, unknown>>();
  const prices: Record<string, unknown>[] = [];
  const portals: Record<string, unknown>[] = [];
  const hooks: Record<string, unknown>[] = [];
  let seq = 0;
  const notFound = () => new StripeError(404, 'resource_missing');
  const client: StripeClient = {
    get: <T>(path: string) => {
      calls.push({ method: 'GET', path });
      if (path === '/account') return Promise.resolve({ id: accountId } as T);
      if (path === '/balance') return Promise.resolve({ livemode: false } as T);
      if (path.startsWith('/prices?')) {
        const lookup = decodeURIComponent(path.split('lookup_keys[]=')[1] ?? '');
        return Promise.resolve({ data: prices.filter((p) => p.lookup_key === lookup) } as T);
      }
      if (path.startsWith('/billing_portal/configurations')) return Promise.resolve({ data: portals } as T);
      if (path.startsWith('/webhook_endpoints')) return Promise.resolve({ data: hooks } as T);
      const obj = objects.get(path);
      return obj === undefined ? Promise.reject(notFound()) : Promise.resolve(obj as T);
    },
    post: <T>(path: string, params: Record<string, FormValue>, key?: string) => {
      calls.push({ method: 'POST', path, params, key });
      seq += 1;
      if (path === '/products' || path === '/coupons') {
        const obj = { ...params };
        objects.set(`${path}/${String(params.id)}`, obj);
        return Promise.resolve(obj as T);
      }
      if (path === '/prices') {
        const obj = { id: `price_${seq}`, active: true, recurring: params.recurring ?? null, ...params };
        prices.push(obj);
        return Promise.resolve(obj as T);
      }
      if (path === '/billing_portal/configurations') {
        const obj = { id: `bpc_${seq}`, ...params };
        portals.push(obj);
        return Promise.resolve(obj as T);
      }
      if (path === '/webhook_endpoints') {
        const obj = { id: `we_${seq}`, secret: 'whsec_nouveau', ...params };
        hooks.push(obj);
        return Promise.resolve(obj as T);
      }
      if (path.startsWith('/webhook_endpoints/')) {
        const hook = hooks.find((h) => path.endsWith(String(h.id)));
        if (hook !== undefined) Object.assign(hook, params);
        return Promise.resolve(hook as T);
      }
      return Promise.reject(notFound());
    },
    del: () => Promise.reject(notFound()),
  };
  return { client, calls, prices, hooks };
}

const posts = (calls: Call[]) => calls.filter((c) => c.method === 'POST');

describe('stripe:setup', () => {
  it('crée produit, prix annuel 24 €, essai 0,50 €, coupon, portail et webhook, avec des clés d’idempotence', async () => {
    const { client, calls } = fakeStripe();
    const result = await setupStripe(client, 'acct_bon', { dryRun: false });
    expect(result.created).toEqual(['produit', 'prix-annuel', 'prix-essai', 'coupon', 'portail', 'webhook']);
    expect(result.productId).toBe(PRODUCT_ID);
    expect(result.couponId).toBe(COUPON_ID);
    expect(result.webhookSecret).toBe('whsec_nouveau');
    const sent = posts(calls);
    expect(sent.every((c) => c.key?.startsWith('laststream-setup-'))).toBe(true);
    const yearly = sent.find((c) => c.params?.lookup_key === YEARLY_LOOKUP)?.params;
    expect(yearly).toMatchObject({ unit_amount: 2400, currency: 'eur', recurring: { interval: 'year' } });
    const trial = sent.find((c) => c.params?.lookup_key === TRIAL_LOOKUP)?.params;
    expect(trial).toMatchObject({ unit_amount: 50, currency: 'eur' });
    expect(trial?.recurring).toBeUndefined();
    const hook = sent.find((c) => c.path === '/webhook_endpoints')?.params;
    expect(hook).toMatchObject({ url: WEBHOOK_URL, enabled_events: WEBHOOK_EVENTS });

    const secrets = workerSecrets(result, 'sk_test_x').map(([name]) => name);
    expect(secrets).toEqual(['STRIPE_SECRET_KEY', 'STRIPE_PRICE_ID', 'STRIPE_TRIAL_PRICE_ID', 'STRIPE_REFERRAL_COUPON_ID', 'STRIPE_PORTAL_CONFIGURATION_ID', 'STRIPE_WEBHOOK_SECRET']);
  });

  it('relancé, ne recrée rien et ne redonne pas le secret du webhook', async () => {
    const stripe = fakeStripe();
    const first = await setupStripe(stripe.client, 'acct_bon', { dryRun: false });
    const before = posts(stripe.calls).length;
    const again = await setupStripe(stripe.client, 'acct_bon', { dryRun: false });
    expect(again.created).toEqual([]);
    expect(posts(stripe.calls).length).toBe(before);
    expect(again.yearlyPriceId).toBe(first.yearlyPriceId);
    expect(again.webhookSecret).toBeUndefined();
    expect(workerSecrets(again, 'sk_test_x').map(([n]) => n)).not.toContain('STRIPE_WEBHOOK_SECRET');
  });

  it('complète les événements d’un webhook existant', async () => {
    const stripe = fakeStripe();
    stripe.hooks.push({ id: 'we_ancien', url: WEBHOOK_URL, enabled_events: ['invoice.paid'] });
    const result = await setupStripe(stripe.client, 'acct_bon', { dryRun: false });
    expect(result.webhookId).toBe('we_ancien');
    expect(result.created).toContain('événements-webhook');
    expect(stripe.hooks[0]?.enabled_events).toEqual(WEBHOOK_EVENTS);
  });

  it('simulation : lit seulement, et liste ce qui serait créé', async () => {
    const { client, calls } = fakeStripe();
    const result = await setupStripe(client, 'acct_bon', { dryRun: true });
    expect(posts(calls)).toEqual([]);
    expect(result.created).toHaveLength(6);
  });

  it('refuse une clé d’un autre compte sans rien créer', async () => {
    const { client, calls } = fakeStripe('acct_autre');
    await expect(setupStripe(client, 'acct_bon', { dryRun: false })).rejects.toThrow(/autre compte/);
    expect(posts(calls)).toEqual([]);
  });

  it('refuse un prix annuel existant au mauvais montant', async () => {
    const stripe = fakeStripe();
    stripe.prices.push({ id: 'price_vieux', lookup_key: YEARLY_LOOKUP, unit_amount: 1200, currency: 'eur', active: true, recurring: { interval: 'year' } });
    await expect(setupStripe(stripe.client, 'acct_bon', { dryRun: false })).rejects.toThrow(/autre montant/);
  });
});
