import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accessReason, EMPTY_BILLING, isAccessExempt } from '../src/billing/access.js';
import { encodeForm, hmacHex, verifyStripeSignature } from '../src/billing/stripe.js';
import { type RunningApp, startApp } from './lt-harness.js';
import { addKidProfile, bootstrapOwner, inviteAndRegister, type Member } from './social-harness.js';
import { createProfileVia, PASSWORD, request } from './user-harness.js';

/** Abonnement de soutien : contrôle d'accès, Stripe Checkout, webhook, parrainage (moitié prix du filleul, 6 mois au parrain). */

const WHSEC = 'whsec_test_secret';
const YEAR = 365 * 24 * 3600;

interface FakeSub {
  id: string;
  customer: string;
  status: string;
  current_period_end: number;
  trial_end: number | null;
  cancel_at_period_end: boolean;
  metadata: Record<string, string>;
}

interface Call {
  method: string;
  path: string;
  form: URLSearchParams;
  version: string | undefined;
}

/** Faux Stripe : enregistre les appels, sert prix, sessions et abonnements. */
function fakeStripe() {
  const calls: Call[] = [];
  const subs = new Map<string, FakeSub>();
  const sessions = new Map<string, Record<string, unknown>>();
  const state = { failDelete: false };
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const form = new URLSearchParams(typeof init?.body === 'string' ? init.body : '');
    calls.push({ method, path: url.pathname, form, version: (init?.headers as Record<string, string> | undefined)?.['stripe-version'] });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (url.pathname === '/v1/prices/price_trial') return json({ unit_amount: 50, currency: 'eur', product: 'prod_test' });
    if (url.pathname === '/v1/prices/price_test') return json({ unit_amount: 2400, currency: 'eur', recurring: { interval: 'year' }, product: 'prod_test' });
    if (url.pathname === '/v1/checkout/sessions') {
      return json(form.get('ui_mode') === 'custom' ? { client_secret: 'cs_test_elements_secret_abc' } : { url: 'https://checkout.stripe.com/c/pay/test' });
    }
    const cs = /^\/v1\/checkout\/sessions\/(.+)$/.exec(url.pathname);
    if (cs !== null) {
      const found = sessions.get(cs[1] ?? '');
      return found === undefined ? json({ error: { code: 'resource_missing' } }, 404) : json(found);
    }
    if (url.pathname === '/v1/billing_portal/sessions') return json({ url: 'https://billing.stripe.com/p/session/test' });
    const sub = /^\/v1\/subscriptions\/(.+)$/.exec(url.pathname);
    if (sub !== null) {
      const found = subs.get(sub[1] ?? '');
      if (found === undefined) return json({ error: { code: 'resource_missing' } }, 404);
      if (method === 'DELETE' && state.failDelete) return json({ error: { type: 'api_error' } }, 500);
      if (method === 'DELETE') found.status = 'canceled';
      if (method === 'POST' && form.has('metadata[account_id]')) found.metadata = { ...found.metadata, account_id: form.get('metadata[account_id]') ?? '' };
      if (method === 'POST' && form.has('cancel_at_period_end')) found.cancel_at_period_end = form.get('cancel_at_period_end') === 'true';
      if (method === 'POST' && form.has('trial_end')) {
        found.trial_end = Number(form.get('trial_end'));
        found.current_period_end = found.trial_end;
        found.status = 'trialing';
      }
      return json(found);
    }
    return json({ error: { code: 'unexpected' } }, 500);
  }) as typeof fetch;
  return { calls, subs, sessions, state, fetchImpl };
}

let app: RunningApp;
let stripe: ReturnType<typeof fakeStripe>;
let owner: Member;
let bob: Member;
let carol: Member;

function enableBilling(extra: Record<string, string> = {}) {
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fake');
  vi.stubEnv('STRIPE_PRICE_ID', 'price_test');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', WHSEC);
  vi.stubEnv('STRIPE_REFERRAL_COUPON_ID', 'coupon_half');
  vi.stubEnv('LASTADDON_PUBLIC_URL', 'https://app.example');
  vi.stubEnv('LASTADDON_BILLING_FREE_UNTIL', '');
  for (const [key, value] of Object.entries(extra)) vi.stubEnv(key, value);
}

async function sendEvent(event: { id: string; type: string; data: { object: Record<string, unknown> } }, secret = WHSEC) {
  const raw = JSON.stringify(event);
  const t = Math.floor(Date.now() / 1000);
  const sig = await hmacHex(secret, `${t}.${raw}`);
  return request<{ received?: boolean; duplicate?: boolean; error?: string }>(app, 'POST', '/billing/stripe/webhook', {
    raw,
    headers: { 'stripe-signature': `t=${t},v1=${sig}`, 'content-type': 'application/json' },
  });
}

async function accountId(member: Member): Promise<string> {
  return (await request<{ account: { id: string } }>(app, 'GET', '/user/me', { token: member.token })).body.account.id;
}

/** Abonnement actif pour `member` : session Checkout terminée puis facture payée. */
async function subscribe(member: Member, n: number, amountPaid = 2400) {
  const id = await accountId(member);
  stripe.subs.set(`sub_${n}`, {
    id: `sub_${n}`,
    customer: `cus_${n}`,
    status: 'active',
    current_period_end: Math.floor(Date.now() / 1000) + YEAR,
    trial_end: null,
    cancel_at_period_end: false,
    metadata: { account_id: id },
  });
  await sendEvent({ id: `evt_co_${n}`, type: 'checkout.session.completed', data: { object: { client_reference_id: id, customer: `cus_${n}`, subscription: `sub_${n}` } } });
  await sendEvent({ id: `evt_inv_${n}`, type: 'invoice.paid', data: { object: { customer: `cus_${n}`, subscription: `sub_${n}`, amount_paid: amountPaid } } });
}

beforeEach(async () => {
  stripe = fakeStripe();
  app = await startApp({ fetch: stripe.fetchImpl });
  owner = await bootstrapOwner(app, 'alice');
  bob = await inviteAndRegister(app, owner, 'bob');
  carol = await inviteAndRegister(app, bob, 'carol');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await app.close();
});

describe('règles d accès (unitaires)', () => {
  const config = { secretKey: 'sk', priceId: 'p', webhookSecret: undefined, referralCouponId: undefined, freeUntil: undefined, referralRewardMonths: 6, automaticTax: false, publicUrl: undefined, trialPriceId: undefined, trialDays: 2, portalConfigurationId: undefined };
  const now = Date.parse('2027-01-01T00:00:00Z');

  it('serveur sans Stripe : accès libre ; propriétaire : toujours', () => {
    expect(accessReason(undefined, false, EMPTY_BILLING, now)).toBe('disabled');
    expect(accessReason(config, true, EMPTY_BILLING, now)).toBe('owner');
    expect(accessReason(config, false, EMPTY_BILLING, now)).toBeNull();
  });

  it('abonnement en cours (avec 3 jours de grâce), accès offert, période de transition', () => {
    expect(accessReason(config, false, { ...EMPTY_BILLING, status: 'active', paidUntil: '2026-12-30T00:00:00.000Z' }, now)).toBe('paid');
    expect(accessReason(config, false, { ...EMPTY_BILLING, status: 'active', paidUntil: '2026-12-20T00:00:00.000Z' }, now)).toBeNull();
    expect(accessReason(config, false, { ...EMPTY_BILLING, status: 'canceled', paidUntil: '2027-06-01T00:00:00.000Z' }, now)).toBeNull();
    expect(accessReason(config, false, { ...EMPTY_BILLING, compUntil: '2027-02-01T00:00:00.000Z' }, now)).toBe('comp');
    expect(accessReason({ ...config, freeUntil: '2027-03-01T00:00:00.000Z' }, false, EMPTY_BILLING, now)).toBe('free');
  });

  it('routes exemptées : compte, connexion, abonnement, administration', () => {
    expect(isAccessExempt('GET', '/user/me')).toBe(true);
    expect(isAccessExempt('GET', '/user/billing')).toBe(true);
    expect(isAccessExempt('POST', '/user/billing/checkout')).toBe(true);
    expect(isAccessExempt('DELETE', '/user/account')).toBe(true);
    expect(isAccessExempt('GET', '/user/profiles')).toBe(true);
    expect(isAccessExempt('GET', '/user/forum/topics/x')).toBe(true);
    expect(isAccessExempt('GET', '/user/profiles/p1/library')).toBe(false);
    expect(isAccessExempt('GET', '/user/invites')).toBe(false);
    expect(isAccessExempt('GET', '/user/account/config')).toBe(false);
  });

  it('signature des webhooks et encodage des formulaires', async () => {
    const raw = '{"id":"evt"}';
    const t = Math.floor(Date.now() / 1000);
    const sig = await hmacHex(WHSEC, `${t}.${raw}`);
    expect(await verifyStripeSignature(`t=${t},v1=${sig}`, raw, WHSEC)).toBe(true);
    expect(await verifyStripeSignature(`t=${t},v1=${sig}`, raw, 'whsec_autre')).toBe(false);
    expect(await verifyStripeSignature(`t=${t - 600},v1=${await hmacHex(WHSEC, `${t - 600}.${raw}`)}`, raw, WHSEC)).toBe(false);
    expect(decodeURIComponent(encodeForm({ a: [{ b: 1 }], c: { d: 'x' }, e: undefined }))).toBe('a[0][b]=1&c[d]=x');
  });
});

describe('contrôle d accès', () => {
  it('sans configuration Stripe, rien ne change (auto-hébergement)', async () => {
    expect((await request(app, 'GET', '/user/invites', { token: bob.token })).status).toBe(200);
    const billing = await request<{ enabled: boolean; access: boolean }>(app, 'GET', '/user/billing', { token: bob.token, headers: { 'x-profile-id': bob.profile } });
    expect(billing.body).toMatchObject({ enabled: false, access: true });
    const me = await request<{ subscription: unknown }>(app, 'GET', '/user/me', { token: bob.token });
    expect(me.body.subscription).toEqual({ enabled: false, required: false });
  });

  it('abonnement activé : 402 sans accès, mais compte, /me et abonnement restent ouverts ; le propriétaire passe', async () => {
    enableBilling();
    const blocked = await request<{ error: string }>(app, 'GET', '/user/invites', { token: bob.token });
    expect(blocked.status).toBe(402);
    expect(blocked.body.error).toBe('subscription_required');
    const me = await request<{ subscription: unknown }>(app, 'GET', '/user/me', { token: bob.token });
    expect(me.status).toBe(200);
    expect(me.body.subscription).toEqual({ enabled: true, required: true });
    const billing = await request<{ access: boolean; price: unknown }>(app, 'GET', '/user/billing', { token: bob.token, headers: { 'x-profile-id': bob.profile } });
    expect(billing.body).toMatchObject({ enabled: true, access: false, price: { amount: 2400, currency: 'eur', interval: 'year' } });
    expect((await request(app, 'GET', '/user/invites', { token: owner.token })).status).toBe(200);
  });

  it('période de transition (LASTADDON_BILLING_FREE_UNTIL) : accès pour tous jusqu à la date', async () => {
    enableBilling({ LASTADDON_BILLING_FREE_UNTIL: new Date(Date.now() + 30 * 86400_000).toISOString() });
    expect((await request(app, 'GET', '/user/invites', { token: bob.token })).status).toBe(200);
  });
});

describe('paiement', () => {
  it('Checkout : prix annuel, compte lié, retour vers l app ; filleul : coupon moitié prix', async () => {
    enableBilling();
    const res = await request<{ url: string }>(app, 'POST', '/user/billing/checkout', { token: carol.token, headers: { 'x-profile-id': carol.profile } });
    expect(res.status).toBe(200);
    expect(res.body.url).toBe('https://checkout.stripe.com/c/pay/test');
    const call = stripe.calls.find((c) => c.path === '/v1/checkout/sessions');
    expect(call?.form.get('mode')).toBe('subscription');
    expect(call?.form.get('line_items[0][price]')).toBe('price_test');
    expect(call?.form.get('client_reference_id')).toBe(await accountId(carol));
    expect(call?.form.get('discounts[0][coupon]')).toBe('coupon_half');
    expect(call?.form.get('success_url')).toBe('https://app.example/?billing=success');
    expect(call?.form.has('subscription_data[trial_end]')).toBe(false);
  });

  it('tarif « J adore » : montant libre au-dessus de 24 €, prix créé sur le produit, renouvelé chaque année ; pas de remise filleul', async () => {
    enableBilling();
    const res = await request<{ url: string }>(app, 'POST', '/user/billing/checkout', { token: carol.token, headers: { 'x-profile-id': carol.profile }, body: { amount: 150000 } });
    expect(res.status).toBe(200);
    const call = stripe.calls.find((c) => c.path === '/v1/checkout/sessions');
    expect(call?.form.has('line_items[0][price]')).toBe(false);
    expect(call?.form.get('line_items[0][price_data][unit_amount]')).toBe('150000');
    expect(call?.form.get('line_items[0][price_data][currency]')).toBe('eur');
    expect(call?.form.get('line_items[0][price_data][product]')).toBe('prod_test');
    expect(call?.form.get('line_items[0][price_data][recurring][interval]')).toBe('year');
    expect(call?.form.get('subscription_data[metadata][tier]')).toBe('jadore');
    expect(call?.form.has('discounts[0][coupon]')).toBe(false);
  });

  it('tarif « J adore » : minimum 24 €, entier, plafond technique de Stripe ; 24 € pile = tarif de base', async () => {
    enableBilling();
    const post = (amount: unknown) => request<{ error?: string }>(app, 'POST', '/user/billing/checkout', { token: bob.token, headers: { 'x-profile-id': bob.profile }, body: { amount } });
    expect((await post(2399)).body.error).toBe('amount_too_low');
    expect((await post(30.5)).body.error).toBe('invalid_amount');
    expect((await post('50')).body.error).toBe('invalid_amount');
    expect((await post(100_000_000)).body.error).toBe('amount_too_high');
    expect((await post(2400)).status).toBe(200);
    const call = stripe.calls.filter((c) => c.path === '/v1/checkout/sessions').at(-1);
    expect(call?.form.get('line_items[0][price]')).toBe('price_test');
    expect(call?.form.get('subscription_data[metadata][tier]')).toBe('standard');
  });

  it('accès déjà acquis (transition) : le premier prélèvement attend sa fin', async () => {
    const until = new Date(Date.now() + 60 * 86400_000).toISOString();
    enableBilling({ LASTADDON_BILLING_FREE_UNTIL: until });
    await request(app, 'POST', '/user/billing/checkout', { token: bob.token, headers: { 'x-profile-id': bob.profile } });
    const call = stripe.calls.find((c) => c.path === '/v1/checkout/sessions');
    expect(Number(call?.form.get('subscription_data[trial_end]'))).toBe(Math.floor(Date.parse(until) / 1000));
  });

  it('webhook : signature refusée, puis abonnement enregistré et accès ouvert ; un événement rejoué est ignoré', async () => {
    enableBilling();
    const bad = await sendEvent({ id: 'evt_x', type: 'invoice.paid', data: { object: {} } }, 'whsec_faux');
    expect(bad.status).toBe(400);
    await subscribe(bob, 1);
    expect((await request(app, 'GET', '/user/invites', { token: bob.token })).status).toBe(200);
    const billing = await request<{ subscribed: boolean; reason: string }>(app, 'GET', '/user/billing', { token: bob.token, headers: { 'x-profile-id': bob.profile } });
    expect(billing.body).toMatchObject({ subscribed: true, reason: 'paid' });
    const again = await sendEvent({ id: 'evt_co_1', type: 'checkout.session.completed', data: { object: {} } });
    expect(again.body).toMatchObject({ duplicate: true });
    expect((await request(app, 'POST', '/user/billing/checkout', { token: bob.token, headers: { 'x-profile-id': bob.profile } })).status).toBe(409);
    const portal = await request<{ url: string }>(app, 'POST', '/user/billing/portal', { token: bob.token, headers: { 'x-profile-id': bob.profile } });
    expect(portal.body.url).toBe('https://billing.stripe.com/p/session/test');
  });

  it('résiliation (subscription.deleted) : l accès se ferme', async () => {
    enableBilling();
    await subscribe(bob, 1);
    const sub = stripe.subs.get('sub_1');
    if (sub !== undefined) sub.status = 'canceled';
    await sendEvent({ id: 'evt_del', type: 'customer.subscription.deleted', data: { object: { id: 'sub_1' } } });
    expect((await request(app, 'GET', '/user/invites', { token: bob.token })).status).toBe(402);
  });
});

describe('essai payant (48 h à 0,50 €)', () => {
  it('nouveau compte : 0,50 € tout de suite, puis 2 jours d essai avant le prix annuel ; proposé dans GET /billing', async () => {
    enableBilling({ STRIPE_TRIAL_PRICE_ID: 'price_trial' });
    const billing = await request<{ trial: { amount: number; days: number } | null }>(app, 'GET', '/user/billing', { token: bob.token, headers: { 'x-profile-id': bob.profile } });
    expect(billing.body.trial).toEqual({ amount: 50, currency: 'eur', days: 2 });
    const res = await request(app, 'POST', '/user/billing/checkout', { token: bob.token, headers: { 'x-profile-id': bob.profile }, body: { amount: 5000 } });
    expect(res.status).toBe(200);
    const call = stripe.calls.find((c) => c.path === '/v1/checkout/sessions');
    expect(call?.form.get('line_items[0][price_data][unit_amount]')).toBe('5000');
    expect(call?.form.get('line_items[1][price]')).toBe('price_trial');
    expect(call?.form.get('subscription_data[trial_period_days]')).toBe('2');
    expect(call?.form.get('subscription_data[metadata][paid_trial]')).toBe('1');
  });

  it('pas d essai sans prix d essai configuré, ni pour un compte déjà abonné une fois', async () => {
    enableBilling();
    await request(app, 'POST', '/user/billing/checkout', { token: bob.token, headers: { 'x-profile-id': bob.profile }, body: {} });
    expect(stripe.calls.at(-1)?.form.has('subscription_data[trial_period_days]')).toBe(false);
    enableBilling({ STRIPE_TRIAL_PRICE_ID: 'price_trial' });
    await subscribe(bob, 1);
    await sendEvent({ id: 'evt_del_1', type: 'customer.subscription.deleted', data: { object: { id: 'sub_1' } } });
    stripe.subs.get('sub_1')!.status = 'canceled';
    await sendEvent({ id: 'evt_upd_1', type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } });
    expect((await request<{ trial: unknown }>(app, 'GET', '/user/billing', { token: bob.token, headers: { 'x-profile-id': bob.profile } })).body.trial).toBeNull();
    await request(app, 'POST', '/user/billing/checkout', { token: bob.token, headers: { 'x-profile-id': bob.profile }, body: {} });
    const call = stripe.calls.filter((c) => c.path === '/v1/checkout/sessions').at(-1);
    expect(call?.form.has('line_items[1][price]')).toBe(false);
    expect(call?.form.has('subscription_data[trial_period_days]')).toBe(false);
  });

  it('la facture de 0,50 € ne compte pas comme premier paiement : le parrain est récompensé à la fin de l essai', async () => {
    enableBilling({ STRIPE_TRIAL_PRICE_ID: 'price_trial' });
    const id = await accountId(carol);
    stripe.subs.set('sub_2', {
      id: 'sub_2', customer: 'cus_2', status: 'trialing', current_period_end: Math.floor(Date.now() / 1000) + 2 * 86400,
      trial_end: Math.floor(Date.now() / 1000) + 2 * 86400, cancel_at_period_end: false, metadata: { account_id: id, paid_trial: '1' },
    });
    await sendEvent({ id: 'evt_co_t', type: 'checkout.session.completed', data: { object: { client_reference_id: id, customer: 'cus_2', subscription: 'sub_2' } } });
    await sendEvent({ id: 'evt_inv_t', type: 'invoice.paid', data: { object: { customer: 'cus_2', subscription: 'sub_2', amount_paid: 25, billing_reason: 'subscription_create' } } });
    // Pendant l'essai : la filleule a accès, le parrain n'a encore rien gagné.
    expect((await request(app, 'GET', '/user/invites', { token: carol.token })).status).toBe(200);
    expect((await request(app, 'GET', '/user/invites', { token: bob.token, headers: { 'x-profile-id': bob.profile } })).status).toBe(402);
    // Fin de l'essai : premier prélèvement annuel.
    stripe.subs.set('sub_2', { ...stripe.subs.get('sub_2')!, status: 'active', current_period_end: Math.floor(Date.now() / 1000) + YEAR });
    await sendEvent({ id: 'evt_inv_t2', type: 'invoice.paid', data: { object: { customer: 'cus_2', subscription: 'sub_2', amount_paid: 1200, billing_reason: 'subscription_cycle' } } });
    expect((await request(app, 'GET', '/user/invites', { token: bob.token, headers: { 'x-profile-id': bob.profile } })).status).toBe(200);
  });
});

describe('parrainage', () => {
  it('parrain abonné : le premier paiement du filleul repousse son échéance de 6 mois (une seule fois)', async () => {
    enableBilling();
    await subscribe(bob, 1);
    const before = stripe.subs.get('sub_1')?.current_period_end ?? 0;
    await subscribe(carol, 2, 1200);
    const after = stripe.subs.get('sub_1')?.current_period_end ?? 0;
    const days = (after - before) / 86400;
    expect(days).toBeGreaterThan(180);
    expect(days).toBeLessThan(185);
    const update = stripe.calls.find((c) => c.method === 'POST' && c.path === '/v1/subscriptions/sub_1');
    expect(update?.form.get('proration_behavior')).toBe('none');
    // Deuxième facture du filleul : pas de nouvelle récompense.
    await sendEvent({ id: 'evt_inv_2b', type: 'invoice.paid', data: { object: { customer: 'cus_2', subscription: 'sub_2', amount_paid: 2400 } } });
    expect(stripe.calls.filter((c) => c.method === 'POST' && c.path === '/v1/subscriptions/sub_1')).toHaveLength(1);
    const billing = await request<{ referral: { earnedMonths: number } }>(app, 'GET', '/user/billing', { token: bob.token, headers: { 'x-profile-id': bob.profile } });
    expect(billing.body.referral.earnedMonths).toBe(6);
  });

  it('parrain non abonné : 6 mois d accès offert ; la remise ne vaut que pour le filleul', async () => {
    enableBilling();
    await subscribe(carol, 2, 1200);
    expect((await request(app, 'GET', '/user/invites', { token: bob.token })).status).toBe(200);
    const billing = await request<{ reason: string; compUntil: string; referral: { discount: boolean } }>(app, 'GET', '/user/billing', { token: bob.token, headers: { 'x-profile-id': bob.profile } });
    expect(billing.body.reason).toBe('comp');
    expect(Date.parse(billing.body.compUntil) - Date.now()).toBeGreaterThan(180 * 86400_000);
    // Le compte de bob a été invité par le propriétaire : remise de filleul aussi.
    expect(billing.body.referral.discount).toBe(true);
  });

  it('facture à 0 € (essai) : pas de récompense', async () => {
    enableBilling();
    await subscribe(carol, 2, 0);
    expect((await request(app, 'GET', '/user/invites', { token: bob.token })).status).toBe(402);
  });
});

describe('résiliation depuis l app', () => {
  it('résilier puis reprendre : fin de période, accès gardé, état relu chez Stripe', async () => {
    enableBilling();
    await subscribe(bob, 1);
    const cancel = await request<{ cancelAtPeriodEnd: boolean; paidUntil: string }>(app, 'POST', '/user/billing/cancel', { token: bob.token, headers: { 'x-profile-id': bob.profile }, body: {} });
    expect(cancel.status).toBe(200);
    expect(cancel.body.cancelAtPeriodEnd).toBe(true);
    expect(stripe.calls.some((c) => c.method === 'POST' && c.path === '/v1/subscriptions/sub_1' && c.form.get('cancel_at_period_end') === 'true')).toBe(true);
    const after = await request<{ cancelAtPeriodEnd: boolean; access: boolean }>(app, 'GET', '/user/billing', { token: bob.token, headers: { 'x-profile-id': bob.profile } });
    expect(after.body).toMatchObject({ cancelAtPeriodEnd: true, access: true });
    expect((await request(app, 'GET', '/user/invites', { token: bob.token })).status).toBe(200);
    const resume = await request<{ cancelAtPeriodEnd: boolean }>(app, 'POST', '/user/billing/resume', { token: bob.token, headers: { 'x-profile-id': bob.profile }, body: {} });
    expect(resume.body.cancelAtPeriodEnd).toBe(false);
    expect((await request<{ cancelAtPeriodEnd: boolean }>(app, 'GET', '/user/billing', { token: bob.token, headers: { 'x-profile-id': bob.profile } })).body.cancelAtPeriodEnd).toBe(false);
  });

  it('sans abonnement : 409 ; serveur auto-hébergé : 404', async () => {
    expect((await request(app, 'POST', '/user/billing/cancel', { token: bob.token, headers: { 'x-profile-id': bob.profile }, body: {} })).status).toBe(404);
    enableBilling();
    const res = await request<{ error: string }>(app, 'POST', '/user/billing/cancel', { token: owner.token, headers: { 'x-profile-id': owner.profile }, body: {} });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('not_subscribed');
  });

  it('supprimer son compte arrête l abonnement chez Stripe', async () => {
    enableBilling();
    await subscribe(bob, 1);
    const res = await request(app, 'DELETE', '/user/account', { token: bob.token, body: { password: PASSWORD } });
    expect(res.status).toBe(204);
    expect(stripe.calls.some((c) => c.method === 'DELETE' && c.path === '/v1/subscriptions/sub_1')).toBe(true);
    expect(stripe.subs.get('sub_1')?.status).toBe('canceled');
  });

  it('suppression du compte refusée si Stripe ne répond pas (aucun abonnement orphelin)', async () => {
    enableBilling();
    await subscribe(bob, 1);
    stripe.state.failDelete = true;
    const res = await request(app, 'DELETE', '/user/account', { token: bob.token, body: { password: PASSWORD } });
    expect(res.status).toBe(502);
    expect((await request(app, 'GET', '/user/me', { token: bob.token })).status).toBe(200);
  });
});

describe('titulaire du compte seulement (LAST-1661)', () => {
  /** Lien du foyer sur `profile` (compte de `member`) consommé : session verrouillée sur ce profil. */
  async function lockedSession(member: Member, profile: string, login: string): Promise<string> {
    const link = await request<{ token: string }>(app, 'POST', `/user/profiles/${profile}/household-invite`, {
      token: member.token,
      headers: { 'x-profile-id': member.profile },
      body: {},
    });
    const redeemed = await request<{ token: string }>(app, 'POST', '/user/household-invites/redeem', { body: { token: link.body.token, login, password: PASSWORD } });
    expect(redeemed.status).toBe(201);
    return redeemed.body.token;
  }

  const WRITES: [string, Record<string, unknown>][] = [
    ['/user/billing/checkout', {}],
    ['/user/billing/cancel', {}],
    ['/user/billing/resume', {}],
    ['/user/billing/portal', {}],
  ];

  it('autre profil adulte ou enfant du foyer : ni prix ni gestion, et toutes les écritures refusées', async () => {
    enableBilling();
    await subscribe(bob, 1);
    const marie = (await createProfileVia<{ id: string }>(app, bob.token, { name: 'Marie' })).body.id;
    const kid = await addKidProfile(app, bob);
    for (const profile of [marie, kid, undefined]) {
      const headers: Record<string, string> = profile === undefined ? {} : { 'x-profile-id': profile };
      const view = await request<Record<string, unknown>>(app, 'GET', '/user/billing', { token: bob.token, headers });
      expect(view.status).toBe(200);
      expect(view.body).toMatchObject({ enabled: true, access: true, canManage: false, subscribed: true });
      for (const key of ['price', 'referral', 'hasCustomer', 'paidUntil', 'maxAmount']) expect(view.body).not.toHaveProperty(key);
      for (const [path, body] of WRITES) {
        const res = await request<{ error: string }>(app, 'POST', path, { token: bob.token, headers, body });
        expect(res.status).toBe(403);
        expect(res.body.error).toBe('main_profile_required');
      }
    }
    expect(stripe.calls.some((c) => c.path === '/v1/checkout/sessions' || c.path === '/v1/billing_portal/sessions')).toBe(false);
    expect(stripe.subs.get('sub_1')?.cancel_at_period_end).toBe(false);
  });

  it('session invitée du foyer (verrouillée), même en se disant profil principal : refusée', async () => {
    enableBilling();
    await subscribe(bob, 1);
    const marie = (await createProfileVia<{ id: string }>(app, bob.token, { name: 'Marie' })).body.id;
    const locked = await lockedSession(bob, marie, 'marie.hub');
    const view = await request<Record<string, unknown>>(app, 'GET', '/user/billing', { token: locked, headers: { 'x-profile-id': bob.profile } });
    expect(view.body).toMatchObject({ canManage: false });
    expect(view.body).not.toHaveProperty('price');
    const res = await request<{ error: string }>(app, 'POST', '/user/billing/cancel', { token: locked, headers: { 'x-profile-id': bob.profile }, body: {} });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('profile_locked');
  });

  it('profil principal protégé par un code : jeton de PIN exigé', async () => {
    enableBilling();
    await subscribe(bob, 1);
    const pin = await request(app, 'PATCH', `/user/profiles/${bob.profile}`, { token: bob.token, headers: { 'x-profile-id': bob.profile }, body: { pin: '1234' } });
    expect(pin.status).toBe(200);
    const headers = { 'x-profile-id': bob.profile };
    expect((await request<{ canManage: boolean }>(app, 'GET', '/user/billing', { token: bob.token, headers })).body.canManage).toBe(false);
    const refused = await request<{ error: string }>(app, 'POST', '/user/billing/portal', { token: bob.token, headers, body: {} });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toBe('pin_required');
    const unlock = await request<{ token: string }>(app, 'POST', `/user/profiles/${bob.profile}/unlock`, { token: bob.token, body: { pin: '1234' } });
    const unlocked = { ...headers, 'x-profile-token': unlock.body.token };
    expect((await request<{ canManage: boolean }>(app, 'GET', '/user/billing', { token: bob.token, headers: unlocked })).body.canManage).toBe(true);
    expect((await request(app, 'POST', '/user/billing/portal', { token: bob.token, headers: unlocked, body: {} })).status).toBe(200);
  });

  it('titulaire sans abonnement (écran « Activer ton accès ») : paie depuis le profil principal', async () => {
    enableBilling();
    const view = await request<{ access: boolean; canManage: boolean; price: unknown }>(app, 'GET', '/user/billing', { token: bob.token, headers: { 'x-profile-id': bob.profile } });
    expect(view.body).toMatchObject({ access: false, canManage: true });
    expect(view.body.price).not.toBeNull();
    expect((await request(app, 'POST', '/user/billing/checkout', { token: bob.token, headers: { 'x-profile-id': bob.profile }, body: {} })).status).toBe(200);
  });
});

describe('payer d abord, sans compte (lien d inscription, LAST-1666)', () => {
  const SESSION = 'cs_test_paidsignup0001';
  let sent: { to: string; subject: string; text: string }[];

  /** Application avec un faux service d'e-mail (le beforeEach commun n'en a pas). */
  async function withMailer() {
    await app.close();
    sent = [];
    app = await startApp({ fetch: stripe.fetchImpl, extra: { mailer: { send: async (m) => { sent.push(m); } } } });
    owner = await bootstrapOwner(app, 'alice');
  }

  /** Paiement terminé chez Stripe : abonnement en essai sans compte, session Checkout complète. */
  function paidAtStripe() {
    stripe.subs.set('sub_9', {
      id: 'sub_9',
      customer: 'cus_9',
      status: 'trialing',
      current_period_end: Math.floor(Date.now() / 1000) + 2 * 24 * 3600,
      trial_end: null,
      cancel_at_period_end: false,
      metadata: { signup: '1', tier: 'standard', paid_trial: '1' },
    });
    const session = { id: SESSION, status: 'complete', customer: 'cus_9', subscription: 'sub_9', metadata: { signup: '1', tier: 'standard' }, customer_details: { email: 'nouveau@example.com' } };
    stripe.sessions.set(SESSION, session);
    return session;
  }

  const raw = (path: string) => fetch(`${app.baseUrl}${path}`, { redirect: 'manual' });

  it('lien public : Checkout sans compte, montant libre et essai, retour sur /user/billing/paid', async () => {
    enableBilling({ STRIPE_TRIAL_PRICE_ID: 'price_trial' });
    const res = await raw('/user/billing/subscribe?euros=50');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('https://checkout.stripe.com/c/pay/test');
    const call = stripe.calls.find((c) => c.path === '/v1/checkout/sessions');
    expect(call?.form.get('metadata[signup]')).toBe('1');
    expect(call?.form.get('line_items[0][price_data][unit_amount]')).toBe('5000');
    expect(call?.form.get('line_items[1][price]')).toBe('price_trial');
    expect(call?.form.get('subscription_data[trial_period_days]')).toBe('2');
    expect(call?.form.get('success_url')).toBe('https://app.example/user/billing/paid?session={CHECKOUT_SESSION_ID}');
    expect(call?.form.has('client_reference_id')).toBe(false);
    expect((await raw('/user/billing/subscribe?euros=10')).status).toBe(400);
    const json = await request<{ url: string }>(app, 'POST', '/user/billing/signup-checkout', { body: {} });
    expect(json.body.url).toBe('https://checkout.stripe.com/c/pay/test');
  });

  it('webhook : lien envoyé par e-mail une fois ; retour de Checkout : écran d inscription ; le compte reprend l abonnement', async () => {
    await withMailer();
    enableBilling({ STRIPE_TRIAL_PRICE_ID: 'price_trial' });
    const session = paidAtStripe();
    await sendEvent({ id: 'evt_signup', type: 'checkout.session.completed', data: { object: session } });
    await sendEvent({ id: 'evt_signup_again', type: 'checkout.session.completed', data: { object: session } });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe('nouveau@example.com');
    const code = /\?invite=([A-Za-z0-9_-]+)/.exec(sent[0]?.text ?? '')?.[1];
    expect(code).toBeDefined();

    const back = await raw(`/user/billing/paid?session=${SESSION}`);
    expect(back.status).toBe(303);
    expect(back.headers.get('location')).toBe(`https://app.example/?invite=${code}`);

    const reg = await request(app, 'POST', '/user/register', { body: { username: 'nouveau', password: PASSWORD, invite: code } });
    expect(reg.status).toBe(201);
    const login = await request<{ token: string }>(app, 'POST', '/user/login', { body: { username: 'nouveau', password: PASSWORD } });
    const billing = await request<{ access: boolean; subscribed: boolean; status: string }>(app, 'GET', '/user/billing', { token: login.body.token });
    expect(billing.body).toMatchObject({ access: true, subscribed: true, status: 'trialing' });
    expect(stripe.subs.get('sub_9')?.metadata.account_id).toBeDefined();

    // Lien déjà utilisé : le retour de Checkout mène à la connexion, et le lien ne sert plus.
    expect((await raw(`/user/billing/paid?session=${SESSION}`)).headers.get('location')).toBe('https://app.example/');
    expect((await request(app, 'POST', '/user/register', { body: { username: 'autre', password: PASSWORD, invite: code } })).status).toBe(403);
  });

  it('retour de Checkout avant le webhook : lien créé depuis Stripe et e-mail envoyé ; session inconnue ou non payée refusée', async () => {
    await withMailer();
    enableBilling({ STRIPE_TRIAL_PRICE_ID: 'price_trial' });
    paidAtStripe();
    const back = await raw(`/user/billing/paid?session=${SESSION}`);
    expect(back.status).toBe(303);
    expect(back.headers.get('location')).toMatch(/^https:\/\/app\.example\/\?invite=/);
    expect(sent).toHaveLength(1);
    // Le webhook qui arrive ensuite ne renvoie pas d'e-mail.
    await sendEvent({ id: 'evt_signup_late', type: 'checkout.session.completed', data: { object: stripe.sessions.get(SESSION) ?? {} } });
    expect(sent).toHaveLength(1);

    stripe.sessions.set('cs_test_notpaidyet0001', { id: 'cs_test_notpaidyet0001', status: 'open', metadata: { signup: '1' } });
    expect((await raw('/user/billing/paid?session=cs_test_notpaidyet0001')).status).toBe(409);
    expect((await raw('/user/billing/paid?session=cs_test_unknown00001')).status).toBe(404);
    expect((await raw('/user/billing/paid?session=nope')).status).toBe(400);
  });

  it('page de paiement du site : session ui_mode custom, secret client et montants ; sans clé publiable, Checkout hébergé', async () => {
    enableBilling({ STRIPE_TRIAL_PRICE_ID: 'price_trial' });
    // Sans clé publiable : la page du site reçoit l'adresse de Checkout hébergé.
    const hosted = await request<{ url: string }>(app, 'POST', '/user/billing/signup-checkout', { body: { ui: 'elements' } });
    expect(hosted.body.url).toBe('https://checkout.stripe.com/c/pay/test');

    vi.stubEnv('STRIPE_PUBLISHABLE_KEY', 'pk_test_abcdefghijkl');
    const res = await request<Record<string, unknown>>(app, 'POST', '/user/billing/signup-checkout', { body: { ui: 'elements', amount: 3600 } });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      clientSecret: 'cs_test_elements_secret_abc',
      publishableKey: 'pk_test_abcdefghijkl',
      currency: 'eur',
      today: 50,
      yearly: 3600,
      trialDays: 2,
      address: false,
    });
    const call = stripe.calls.filter((c) => c.path === '/v1/checkout/sessions').at(-1);
    expect(call?.version).toBe('2025-09-30.clover');
    expect(call?.form.get('ui_mode')).toBe('custom');
    expect(call?.form.get('return_url')).toBe('https://app.example/user/billing/paid?session={CHECKOUT_SESSION_ID}');
    expect(call?.form.has('success_url')).toBe(false);
    expect(call?.form.has('cancel_url')).toBe(false);
    expect(call?.form.has('locale')).toBe(false);
    expect(call?.form.get('metadata[signup]')).toBe('1');
    expect(call?.form.get('metadata[tier]')).toBe('jadore');
    expect(call?.form.get('line_items[0][price_data][unit_amount]')).toBe('3600');
    expect(call?.form.get('line_items[1][price]')).toBe('price_trial');
    expect(call?.form.get('subscription_data[trial_period_days]')).toBe('2');
    expect(call?.form.get('allow_promotion_codes')).toBe('true');

    // Tarif de base ; montant trop bas refusé ; clé publiable mal formée ignorée.
    const standard = await request<{ yearly: number }>(app, 'POST', '/user/billing/signup-checkout', { body: { ui: 'elements' } });
    expect(standard.body.yearly).toBe(2400);
    expect((await request(app, 'POST', '/user/billing/signup-checkout', { body: { ui: 'elements', amount: 1000 } })).status).toBe(400);
    vi.stubEnv('STRIPE_PUBLISHABLE_KEY', 'sk_live_oops');
    expect((await request<{ url: string }>(app, 'POST', '/user/billing/signup-checkout', { body: { ui: 'elements' } })).body.url).toBe('https://checkout.stripe.com/c/pay/test');
  });

  it('serveur auto-hébergé : aucune de ces routes', async () => {
    expect((await raw('/user/billing/subscribe')).status).toBe(404);
    expect((await raw(`/user/billing/paid?session=${SESSION}`)).status).toBe(404);
  });
});

describe('migration 36', () => {
  it('ne touche pas aux quotas de billets (règle propre au service en ligne, réglée dans /admin)', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const { wrapSqlite } = await import('../src/platform/node/user-db.js');
    const { MIGRATIONS, migrate } = await import('../src/user/migrations.js');
    const db = wrapSqlite(new DatabaseSync(':memory:'));
    migrate(db, MIGRATIONS.filter((m) => m.version < 36));
    db.prepare('INSERT INTO accounts (id, username, password_hash, is_owner, created_at, invite_quota) VALUES (?, ?, ?, 0, ?, ?)').run('a', 'a', 'x', '2026-01-01', 4);
    migrate(db);
    expect(Number(db.prepare('SELECT invite_quota AS q FROM accounts WHERE id = ?').get('a')?.q)).toBe(4);
    expect(db.prepare("SELECT value FROM app_settings WHERE key = 'invite_default_quota'").get()).toBeUndefined();
  });
});
