import type { AppDeps } from '../deps.js';
import type { App, Ctx } from '../http/app-env.js';
import { sendJson } from '../http/respond.js';
import { isRecord } from '../sources/http.js';
import type { UserBackend, UserRepo } from '../user/repo.js';
import { assertNotLocked, assertUnlocked, nowIso, type Session, sessionOf } from '../user/session.js';
import { UserApiError } from '../user/validation.js';
import { accessReason, accessUntil, addMonths, type BillingState, EMPTY_BILLING } from './access.js';
import { type BillingConfig, billingConfig } from './config.js';
import { signupLinkEmail } from './mail.js';
import type { PaidSignup } from './store.js';
import {
  createStripeClient,
  type FormValue,
  periodEnd,
  STRIPE_ELEMENTS_API_VERSION,
  StripeError,
  type StripeClient,
  type StripeSubscription,
  verifyStripeSignature,
} from './stripe.js';

/** Statuts d'un abonnement encore en cours (paiement à venir ou en relance). */
const RUNNING: ReadonlySet<string> = new Set(['active', 'trialing', 'past_due']);
/** Stripe refuse un essai qui finit dans moins de 48 h. */
const MIN_TRIAL_MS = 48 * 3600 * 1000;
/** Prix affiché, relu chez Stripe au plus une fois par heure. */
const PRICE_TTL_MS = 3600 * 1000;

interface PriceView {
  amount: number;
  currency: string;
  interval: string;
  /** Produit Stripe du prix (le tarif « J'adore » crée un prix libre sur ce même produit). */
  product: string | null;
}

/** Plus grand montant qu'accepte Stripe pour un prix (8 chiffres, en centimes). */
const MAX_AMOUNT = 99_999_999;

/**
 * Montant annuel demandé par le tarif « Soutenir, J'adore » (centimes, entier), ou undefined pour le tarif de base.
 * Le minimum est le prix de base : un montant égal revient au tarif de base.
 */
function chosenAmount(body: unknown, base: PriceView): number | undefined {
  const raw = isRecord(body) ? body.amount : undefined;
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'number' || !Number.isInteger(raw)) throw new UserApiError(400, 'invalid_amount');
  if (raw < base.amount) throw new UserApiError(400, 'amount_too_low');
  if (raw > MAX_AMOUNT) throw new UserApiError(400, 'amount_too_high');
  return raw === base.amount ? undefined : raw;
}

/**
 * Ligne d'abonnement du tarif choisi : le prix de base, ou pour « Soutenir, J'adore » un montant libre (au moins le prix
 * de base) sur le même produit, renouvelé chaque année au même montant. `amount` : undefined au tarif de base.
 */
async function tierLineItem(stripe: StripeClient, config: BillingConfig, body: unknown): Promise<{ amount: number | undefined; lineItem: Record<string, FormValue> }> {
  if (!isRecord(body) || body.amount === undefined || body.amount === null) return { amount: undefined, lineItem: { price: config.priceId, quantity: 1 } };
  const basePrice = await priceOf(stripe, config.priceId);
  if (basePrice === null || basePrice.product === null) throw new UserApiError(502, 'billing_unavailable');
  const amount = chosenAmount(body, basePrice);
  if (amount === undefined) return { amount: undefined, lineItem: { price: config.priceId, quantity: 1 } };
  return {
    amount,
    lineItem: { quantity: 1, price_data: { currency: basePrice.currency, product: basePrice.product, unit_amount: amount, recurring: { interval: basePrice.interval } } },
  };
}

let priceCache: { id: string; at: number; value: PriceView | null } | undefined;

async function priceOf(stripe: StripeClient, priceId: string): Promise<PriceView | null> {
  if (priceCache !== undefined && priceCache.id === priceId && Date.now() - priceCache.at < PRICE_TTL_MS) return priceCache.value;
  let value: PriceView | null = null;
  try {
    const price = await stripe.get<{ unit_amount?: number; currency?: string; recurring?: { interval?: string }; product?: string | { id?: string } }>(
      `/prices/${encodeURIComponent(priceId)}`,
    );
    if (typeof price.unit_amount === 'number' && typeof price.currency === 'string') {
      const product = typeof price.product === 'string' ? price.product : (price.product?.id ?? null);
      value = { amount: price.unit_amount, currency: price.currency, interval: price.recurring?.interval ?? 'year', product };
    }
  } catch {
    value = null;
  }
  priceCache = { id: priceId, at: Date.now(), value };
  return value;
}

const iso = (seconds: number | undefined | null): string | null => (typeof seconds === 'number' ? new Date(seconds * 1000).toISOString() : null);
const later = (a: string | null, b: string | null): string | null => (a === null ? b : b === null ? a : a > b ? a : b);

/** Le compte peut-il encore prendre l'essai payant ? (jamais abonné, jamais payé, essai configuré) */
function isTrialEligible(config: BillingConfig, state: BillingState): config is BillingConfig & { trialPriceId: string } {
  return config.trialPriceId !== undefined && state.subscriptionId === null && state.firstPaidAt === null;
}

function isRunning(state: BillingState): boolean {
  return state.subscriptionId !== null && state.status !== null && RUNNING.has(state.status);
}

function baseUrl(c: Ctx, config: BillingConfig): string {
  return (config.publicUrl ?? new URL(c.req.url).origin).replace(/\/+$/, '');
}

function stripeOf(deps: AppDeps, config: BillingConfig): StripeClient {
  return createStripeClient(config.secretKey, deps.fetch ?? fetch);
}

function stripeFailure(err: unknown): never {
  if (err instanceof StripeError) {
    console.error('[billing] appel Stripe refusé', err.status, err.code);
    throw new UserApiError(502, 'billing_unavailable');
  }
  throw err;
}

/** Relit un abonnement chez Stripe (source de vérité) et l'enregistre sur son compte. Renvoie le compte, ou undefined. */
async function syncSubscription(stripe: StripeClient, users: UserRepo, subscriptionId: string, hintAccountId?: string): Promise<string | undefined> {
  return (await syncSubscriptionFull(stripe, users, subscriptionId, hintAccountId))?.accountId;
}

async function syncSubscriptionFull(
  stripe: StripeClient,
  users: UserRepo,
  subscriptionId: string,
  hintAccountId?: string,
): Promise<{ accountId: string; sub: StripeSubscription } | undefined> {
  const sub = await stripe.get<StripeSubscription>(`/subscriptions/${encodeURIComponent(subscriptionId)}`);
  const fromMeta = sub.metadata?.account_id ?? hintAccountId;
  let accountId = fromMeta !== undefined && (await users.billingAccountExists(fromMeta)) ? fromMeta : undefined;
  accountId ??= await users.accountOfBillingCustomer(sub.customer);
  if (accountId === undefined) return undefined;
  await applyStripeSubscription(users, accountId, sub);
  return { accountId, sub };
}

/**
 * Récompense du parrain (premier paiement de son filleul) : abonné en cours, sa prochaine échéance Stripe est repoussée
 * de `months` mois ; sinon (ou si Stripe refuse), son accès offert est prolongé d'autant.
 */
async function rewardInviter(stripe: StripeClient, users: UserRepo, config: BillingConfig, inviterId: string, inviteeId: string): Promise<void> {
  const months = config.referralRewardMonths;
  const now = nowIso();
  const state = await users.billingOf(inviterId);
  if (isRunning(state) && state.subscriptionId !== null) {
    const from = later(state.paidUntil, now) ?? now;
    const until = addMonths(from, months);
    try {
      await stripe.post(
        `/subscriptions/${encodeURIComponent(state.subscriptionId)}`,
        { trial_end: Math.floor(Date.parse(until) / 1000), proration_behavior: 'none' },
        `referral-reward-${inviteeId}`,
      );
      await syncSubscription(stripe, users, state.subscriptionId, inviterId);
      return;
    } catch (err) {
      console.error('[billing] report d échéance du parrain refusé, accès offert à la place', err instanceof StripeError ? err.code : 'inconnu');
    }
  }
  const from = later(later(state.paidUntil, config.freeUntil ?? null), now) ?? now;
  await users.extendBillingComp(inviterId, months, from, now);
}

/** Session Stripe Checkout (champs lus). */
interface CheckoutSession {
  id?: string;
  status?: string;
  customer?: unknown;
  subscription?: unknown;
  metadata?: Record<string, string> | null;
  customer_details?: { email?: string | null } | null;
  customer_email?: string | null;
}

const CHECKOUT_SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]{10,200}$/;

/** Lien d'inscription d'une session Checkout payée sans compte (créé une fois, complété ensuite). */
async function recordSignup(stripe: StripeClient, users: UserRepo, session: CheckoutSession): Promise<{ sessionId: string; signup: PaidSignup } | undefined> {
  const sessionId = str(session.id);
  if (sessionId === undefined || session.metadata?.signup !== '1') return undefined;
  const subscriptionId = idOf(session.subscription) ?? null;
  let status: string | null = null;
  let paidUntil: string | null = null;
  if (subscriptionId !== null) {
    const sub = await stripe.get<StripeSubscription>(`/subscriptions/${encodeURIComponent(subscriptionId)}`);
    status = sub.status;
    paidUntil = iso(periodEnd(sub));
  }
  const email = str(session.customer_details?.email ?? undefined) ?? str(session.customer_email ?? undefined) ?? null;
  const signup = await users.ensurePaidSignup({ sessionId, customerId: idOf(session.customer) ?? null, subscriptionId, status, paidUntil, email }, nowIso());
  return { sessionId, signup };
}

/** Adresse du lien d'inscription (écran « Rejoindre » de l'app, code prérempli). */
const signupLink = (base: string, code: string): string => `${base}/?invite=${encodeURIComponent(code)}`;

/** Envoie le lien d'inscription par e-mail, une seule fois. Un échec du service d'e-mail est levé (et l'envoi réessayable). */
async function mailSignupLink(deps: AppDeps, users: UserRepo, base: string, sessionId: string, signup: PaidSignup): Promise<void> {
  if (deps.mailer === undefined || signup.email === null || signup.emailSentAt !== null || signup.claimed) return;
  if (!(await users.markPaidSignupEmailed(sessionId, nowIso()))) return;
  try {
    await deps.mailer.send(signupLinkEmail(signup.email, signupLink(base, signup.inviteCode)));
  } catch (err) {
    await users.unmarkPaidSignupEmailed(sessionId).catch(() => undefined);
    throw err;
  }
}

/** Adresse publique de l'app pour les liens hors requête (webhook) : LASTADDON_PUBLIC_URL. */
function publicBase(config: BillingConfig): string | undefined {
  return config.publicUrl?.replace(/\/+$/, '');
}

interface StripeEvent {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
/** Identifiant d'un champ Stripe qui peut être une chaîne ou un objet développé. */
const idOf = (v: unknown): string | undefined => str(v) ?? (isRecord(v) ? str(v.id) : undefined);

async function handleEvent(event: StripeEvent, stripe: StripeClient, users: UserRepo, config: BillingConfig, deps: AppDeps): Promise<void> {
  const obj = event.data.object;
  switch (event.type) {
    case 'checkout.session.completed': {
      // Paiement sans compte (site) : crée le lien d'inscription et l'envoie par e-mail.
      if (isRecord(obj.metadata) && obj.metadata.signup === '1') {
        const recorded = await recordSignup(stripe, users, obj as CheckoutSession);
        const base = publicBase(config);
        if (recorded !== undefined && base !== undefined) await mailSignupLink(deps, users, base, recorded.sessionId, recorded.signup);
        return;
      }
      const accountId = str(obj.client_reference_id);
      const customerId = idOf(obj.customer);
      const subscriptionId = idOf(obj.subscription);
      if (accountId === undefined || !(await users.billingAccountExists(accountId))) return;
      if (customerId !== undefined) await users.setBillingCustomer(accountId, customerId, nowIso());
      if (subscriptionId !== undefined) await syncSubscription(stripe, users, subscriptionId, accountId);
      return;
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
    case 'customer.subscription.paused':
    case 'customer.subscription.resumed': {
      const subscriptionId = idOf(obj.id);
      if (subscriptionId !== undefined) await syncSubscription(stripe, users, subscriptionId);
      return;
    }
    case 'invoice.paid': {
      // API récentes : l'abonnement d'une facture est sous parent.subscription_details.
      const parent = isRecord(obj.parent) && isRecord(obj.parent.subscription_details) ? obj.parent.subscription_details.subscription : undefined;
      const subscriptionId = idOf(obj.subscription) ?? idOf(parent);
      const customerId = idOf(obj.customer);
      const synced = subscriptionId === undefined ? undefined : await syncSubscriptionFull(stripe, users, subscriptionId);
      let accountId = synced?.accountId;
      if (accountId === undefined && customerId !== undefined) accountId = await users.accountOfBillingCustomer(customerId);
      if (accountId === undefined) return;
      const paid = typeof obj.amount_paid === 'number' ? obj.amount_paid : 0;
      if (paid <= 0) return;
      // Facture d'ouverture d'un essai payant (0,50 €) : ce n'est pas encore le premier paiement annuel. Le parrain est
      // récompensé, et le filleul compté comme payant, au premier vrai prélèvement (fin de l'essai).
      if (obj.billing_reason === 'subscription_create' && synced?.sub.metadata?.paid_trial === '1') return;
      const inviterId = await users.recordBillingFirstPayment(accountId, config.referralRewardMonths, nowIso());
      if (inviterId !== null) await rewardInviter(stripe, users, config, inviterId, accountId);
      return;
    }
    default:
      return;
  }
}

/** Accès du compte de la session à l'abonnement de soutien, pour /user/me : `required` vrai si l'app doit proposer l'abonnement. */
export function sessionSubscription(session: Session): { enabled: boolean; required: boolean } {
  const config = billingConfig();
  if (config === undefined) return { enabled: false, required: false };
  const reason = accessReason(config, session.account.isOwner, { ...EMPTY_BILLING, ...session.access }, Date.now());
  return { enabled: true, required: reason === null };
}

/** Essai payant proposé à ce compte (prix et durée), ou null. */
async function trialView(deps: AppDeps, config: BillingConfig, state: BillingState): Promise<{ amount: number; currency: string; days: number } | null> {
  if (!isTrialEligible(config, state)) return null;
  const covered = later(state.compUntil, config.freeUntil ?? null);
  if (covered !== null && Date.parse(covered) - Date.now() > MIN_TRIAL_MS) return null;
  const price = await priceOf(stripeOf(deps, config), config.trialPriceId);
  return price === null ? null : { amount: price.amount, currency: price.currency, days: config.trialDays };
}

/** Routes /user/billing (montées dans le routeur /user : limites et erreurs communes). */
export function registerBillingUserRoutes(router: App, deps: AppDeps, backend: UserBackend): void {
  const db = (): UserRepo => backend.users();

  /**
   * Titulaire du compte : seul à gérer l'abonnement (payer, résilier, carte et factures). Jamais une session verrouillée
   * sur un profil invité (403 profile_locked), jamais un autre profil du foyer ni un profil enfant (403
   * main_profile_required) : la requête porte X-Profile-Id = profil principal, avec son jeton de PIN s'il en a un (403
   * pin_required sinon). Compte sans aucun profil (tout juste créé) : la session suffit.
   */
  async function billingManagerOf(users: UserRepo, c: Ctx): Promise<Session> {
    const session = await sessionOf(users, c);
    await assertBillingManager(users, session, c);
    return session;
  }

  async function assertBillingManager(users: UserRepo, session: Session, c: Ctx): Promise<void> {
    assertNotLocked(session);
    if ((await users.listProfiles(session.account.id)).length === 0) return;
    const mainId = await backend.admin().mainProfileId(session.account.id);
    const actorId = c.req.header('x-profile-id');
    if (mainId === null || actorId === undefined || actorId !== mainId) throw new UserApiError(403, 'main_profile_required');
    const actor = await users.findProfile(session.account.id, actorId);
    if (actor === undefined || actor.isKid) throw new UserApiError(403, 'main_profile_required');
    assertUnlocked(c, session, actor, deps.secret);
  }

  /** Vrai si la requête vient du titulaire du compte (mêmes règles que billingManagerOf, sans lever d'erreur). */
  async function isBillingManager(users: UserRepo, session: Session, c: Ctx): Promise<boolean> {
    try {
      await assertBillingManager(users, session, c);
      return true;
    } catch (err) {
      if (err instanceof UserApiError && err.status === 403) return false;
      throw err;
    }
  }

  /** État de l'abonnement du compte. Répond aussi sur un serveur sans abonnement (enabled: false). */
  router.get('/billing', async (c) => {
    const users = db();
    const session = await sessionOf(users, c);
    const config = billingConfig();
    if (config === undefined) return sendJson(c, { enabled: false, access: true, reason: 'disabled' });
    const state = await users.billingOf(session.account.id);
    const reason = accessReason(config, session.account.isOwner, state, Date.now());
    const summary = {
      enabled: true,
      access: reason !== null,
      reason,
      accessUntil: reason === 'owner' ? null : accessUntil(config, state),
      subscribed: isRunning(state),
      status: state.status,
    };
    // Membres du foyer (autres profils, enfants, sessions invitées) : l'état d'accès seulement, ni prix, ni échéances, ni
    // parrainage, ni moyen de paiement. Seul le titulaire voit et gère l'abonnement.
    if (!(await isBillingManager(users, session, c))) return sendJson(c, { ...summary, canManage: false });
    const inviter = state.firstPaidAt === null ? await users.billingInviterOf(session.account.id) : null;
    return sendJson(c, {
      ...summary,
      paidUntil: state.paidUntil,
      cancelAtPeriodEnd: state.cancelAtPeriodEnd,
      compUntil: state.compUntil,
      freeUntil: config.freeUntil ?? null,
      canManage: true,
      hasCustomer: state.customerId !== null,
      price: await priceOf(stripeOf(deps, config), config.priceId).then((p) => (p === null ? null : { amount: p.amount, currency: p.currency, interval: p.interval })),
      maxAmount: MAX_AMOUNT,
      trial: await trialView(deps, config, state),
      referral: {
        discount: inviter !== null && config.referralCouponId !== undefined,
        rewardMonths: config.referralRewardMonths,
        earnedMonths: await users.billingRewardMonths(session.account.id),
      },
    });
  });

  /** Ouvre une session Stripe Checkout (abonnement annuel) et renvoie son adresse. */
  router.post('/billing/checkout', async (c) => {
    const config = billingConfig();
    if (config === undefined) throw new UserApiError(404, 'billing_disabled');
    const users = db();
    const session = await billingManagerOf(users, c);
    const accountId = session.account.id;
    const state = await users.billingOf(accountId);
    if (isRunning(state) && !state.cancelAtPeriodEnd) throw new UserApiError(409, 'already_subscribed');
    if (isRunning(state)) throw new UserApiError(409, 'manage_in_portal');
    const now = Date.now();
    // Accès déjà acquis (offert, transition) : le premier prélèvement attend la fin de cet accès.
    const covered = later(state.compUntil, config.freeUntil ?? null);
    const trialEnd = covered !== null && Date.parse(covered) - now > MIN_TRIAL_MS ? Math.floor(Date.parse(covered) / 1000) : undefined;
    const stripe = stripeOf(deps, config);
    const { amount, lineItem } = await tierLineItem(stripe, config, c.get('body'));
    // La remise du filleul (moitié prix) vaut pour le tarif de base seulement.
    const discount =
      amount === undefined && state.firstPaidAt === null && config.referralCouponId !== undefined && (await users.billingInviterOf(accountId)) !== null;
    const tier = amount === undefined ? 'standard' : 'jadore';
    // Essai payant : une seule fois par compte (jamais abonné, jamais payé), et pas quand un accès offert couvre déjà
    // le début (le premier prélèvement attend alors la fin de cet accès).
    const paidTrial = trialEnd === undefined && isTrialEligible(config, state);
    const lineItems: Record<string, FormValue>[] = paidTrial ? [lineItem, { price: config.trialPriceId, quantity: 1 }] : [lineItem];
    const subMetadata: Record<string, FormValue> = { account_id: accountId, tier, paid_trial: paidTrial ? '1' : undefined };
    const base = baseUrl(c, config);
    try {
      const checkout = await stripe.post<{ url?: string }>('/checkout/sessions', {
        mode: 'subscription',
        line_items: lineItems,
        client_reference_id: accountId,
        customer: state.customerId ?? undefined,
        customer_update: state.customerId !== null && config.automaticTax ? { address: 'auto', name: 'auto' } : undefined,
        metadata: { account_id: accountId, tier },
        subscription_data: { metadata: subMetadata, trial_end: trialEnd, trial_period_days: paidTrial ? config.trialDays : undefined },
        discounts: discount ? [{ coupon: config.referralCouponId }] : undefined,
        allow_promotion_codes: discount ? undefined : true,
        automatic_tax: config.automaticTax ? { enabled: true } : undefined,
        billing_address_collection: config.automaticTax ? 'required' : undefined,
        locale: 'auto',
        success_url: `${base}/?billing=success`,
        cancel_url: `${base}/?billing=cancel`,
      });
      if (checkout.url === undefined) throw new StripeError(502, 'no_url');
      return sendJson(c, { url: checkout.url });
    } catch (err) {
      return stripeFailure(err);
    }
  });

  /**
   * Résiliation (`cancel: true`) ou reprise (`cancel: false`) depuis l'app, sans passer par le portail Stripe. La
   * résiliation prend effet à la fin de la période payée : l'accès reste ouvert jusque-là, plus rien n'est prélevé.
   */
  const setCancel = (cancel: boolean) => async (c: Ctx) => {
    const config = billingConfig();
    if (config === undefined) throw new UserApiError(404, 'billing_disabled');
    const users = db();
    const session = await billingManagerOf(users, c);
    const accountId = session.account.id;
    const state = await users.billingOf(accountId);
    if (!isRunning(state) || state.subscriptionId === null) throw new UserApiError(409, 'not_subscribed');
    if (state.cancelAtPeriodEnd === cancel) return sendJson(c, { cancelAtPeriodEnd: cancel, paidUntil: state.paidUntil });
    try {
      const sub = await stripeOf(deps, config).post<StripeSubscription>(`/subscriptions/${encodeURIComponent(state.subscriptionId)}`, {
        cancel_at_period_end: cancel,
      });
      await applyStripeSubscription(users, accountId, sub);
      return sendJson(c, { cancelAtPeriodEnd: sub.cancel_at_period_end === true, paidUntil: iso(periodEnd(sub)) });
    } catch (err) {
      return stripeFailure(err);
    }
  };
  router.post('/billing/cancel', setCancel(true));
  router.post('/billing/resume', setCancel(false));

  /** Ouvre le portail client Stripe (carte, factures, résiliation). */
  router.post('/billing/portal', async (c) => {
    const config = billingConfig();
    if (config === undefined) throw new UserApiError(404, 'billing_disabled');
    const users = db();
    const session = await billingManagerOf(users, c);
    const state = await users.billingOf(session.account.id);
    if (state.customerId === null) throw new UserApiError(404, 'no_customer');
    try {
      const portal = await stripeOf(deps, config).post<{ url?: string }>('/billing_portal/sessions', {
        customer: state.customerId,
        return_url: `${baseUrl(c, config)}/?billing=portal`,
        configuration: config.portalConfigurationId,
      });
      if (portal.url === undefined) throw new StripeError(502, 'no_url');
      return sendJson(c, { url: portal.url });
    } catch (err) {
      return stripeFailure(err);
    }
  });

  // ---------- Payer d'abord, sans compte (site) : le paiement donne un lien d'inscription ----------

  /**
   * Session Checkout pour un visiteur sans compte (tarif de base, ou montant libre « J'adore » en centimes). Essai payant
   * si configuré. Au retour, /user/billing/paid crée le lien d'inscription ; le webhook l'envoie aussi par e-mail.
   */
  async function signupCheckoutUrl(c: Ctx, config: BillingConfig, body: unknown): Promise<string> {
    const stripe = stripeOf(deps, config);
    const { amount, lineItem } = await tierLineItem(stripe, config, body);
    const tier = amount === undefined ? 'standard' : 'jadore';
    const paidTrial = config.trialPriceId !== undefined;
    const lineItems: Record<string, FormValue>[] = paidTrial ? [lineItem, { price: config.trialPriceId, quantity: 1 }] : [lineItem];
    const base = baseUrl(c, config);
    try {
      const checkout = await stripe.post<{ url?: string }>('/checkout/sessions', {
        mode: 'subscription',
        line_items: lineItems,
        metadata: { signup: '1', tier },
        subscription_data: { metadata: { signup: '1', tier, paid_trial: paidTrial ? '1' : undefined }, trial_period_days: paidTrial ? config.trialDays : undefined },
        allow_promotion_codes: true,
        automatic_tax: config.automaticTax ? { enabled: true } : undefined,
        billing_address_collection: config.automaticTax ? 'required' : undefined,
        locale: 'auto',
        success_url: `${base}/user/billing/paid?session={CHECKOUT_SESSION_ID}`,
        cancel_url: (config.siteUrl ?? base).replace(/\/+$/, '') + '/',
      });
      if (checkout.url === undefined) throw new StripeError(502, 'no_url');
      return checkout.url;
    } catch (err) {
      return stripeFailure(err);
    }
  }

  /**
   * Page de paiement du site (laststream.app/paiement/, LAST-1670) : session Checkout en ui_mode « custom », payée avec
   * le Payment Element de Stripe.js sur la page du site. Même contenu que la session hébergée (tarif, essai payant,
   * métadonnées, codes promo) ; au retour, le même /user/billing/paid crée le lien d'inscription.
   * Renvoie le secret client de la session, la clé publiable et les montants à afficher (centimes).
   */
  async function signupCheckoutElements(c: Ctx, config: BillingConfig, publishableKey: string, body: unknown) {
    const stripe = stripeOf(deps, config);
    const { amount, lineItem } = await tierLineItem(stripe, config, body);
    const base = await priceOf(stripe, config.priceId);
    const trial = config.trialPriceId === undefined ? null : await priceOf(stripe, config.trialPriceId);
    if (base === null || (config.trialPriceId !== undefined && trial === null)) throw new UserApiError(502, 'billing_unavailable');
    const tier = amount === undefined ? 'standard' : 'jadore';
    const paidTrial = config.trialPriceId !== undefined;
    const lineItems: Record<string, FormValue>[] = paidTrial ? [lineItem, { price: config.trialPriceId, quantity: 1 }] : [lineItem];
    const yearly = amount ?? base.amount;
    try {
      const checkout = await stripe.post<{ client_secret?: string }>(
        '/checkout/sessions',
        {
          ui_mode: 'custom',
          mode: 'subscription',
          line_items: lineItems,
          metadata: { signup: '1', tier },
          subscription_data: { metadata: { signup: '1', tier, paid_trial: paidTrial ? '1' : undefined }, trial_period_days: paidTrial ? config.trialDays : undefined },
          allow_promotion_codes: true,
          automatic_tax: config.automaticTax ? { enabled: true } : undefined,
          billing_address_collection: config.automaticTax ? 'required' : undefined,
          return_url: `${baseUrl(c, config)}/user/billing/paid?session={CHECKOUT_SESSION_ID}`,
        },
        undefined,
        STRIPE_ELEMENTS_API_VERSION,
      );
      if (typeof checkout.client_secret !== 'string' || checkout.client_secret === '') throw new StripeError(502, 'no_client_secret');
      return {
        clientSecret: checkout.client_secret,
        publishableKey,
        currency: base.currency,
        /** Payé aujourd'hui : l'essai (0,50 €), ou la première année sans essai. */
        today: trial?.amount ?? yearly,
        /** Prélevé à la fin de l'essai, puis chaque année. */
        yearly,
        trialDays: paidTrial ? config.trialDays : 0,
        address: config.automaticTax,
      };
    } catch (err) {
      return stripeFailure(err);
    }
  }

  /**
   * Paiement sans compte, appelé en JavaScript : `{ amount? }` (centimes) → `{ url }` de Stripe Checkout hébergé.
   * Avec `ui: 'elements'` (page de paiement du site) et une clé publiable configurée : `{ clientSecret, … }` à la place.
   */
  router.post('/billing/signup-checkout', async (c) => {
    const config = billingConfig();
    if (config === undefined) throw new UserApiError(404, 'billing_disabled');
    const body = c.get('body');
    if (isRecord(body) && body.ui === 'elements' && config.publishableKey !== undefined) {
      return sendJson(c, await signupCheckoutElements(c, config, config.publishableKey, body));
    }
    return sendJson(c, { url: await signupCheckoutUrl(c, config, body) });
  });

  /**
   * Paiement sans compte par simple lien (boutons du site) : `?euros=<entier>` pour « Soutenir, J'adore » (au moins le
   * prix de base), rien pour le tarif de base. Redirige vers Stripe Checkout.
   */
  router.get('/billing/subscribe', async (c) => {
    const config = billingConfig();
    if (config === undefined) throw new UserApiError(404, 'billing_disabled');
    const raw = c.req.query('euros');
    let body: Record<string, unknown> = {};
    if (raw !== undefined && raw !== '') {
      if (!/^\d{1,7}$/.test(raw)) throw new UserApiError(400, 'invalid_amount');
      body = { amount: Number(raw) * 100 };
    }
    return c.redirect(await signupCheckoutUrl(c, config, body), 303);
  });

  /**
   * Retour de Stripe Checkout après un paiement sans compte : crée (ou retrouve) le lien d'inscription et ouvre l'écran
   * « Rejoindre » de l'app avec ce lien. Lien déjà utilisé : écran de connexion.
   */
  router.get('/billing/paid', async (c) => {
    const config = billingConfig();
    if (config === undefined) throw new UserApiError(404, 'billing_disabled');
    const sessionId = c.req.query('session') ?? '';
    if (!CHECKOUT_SESSION_ID.test(sessionId)) throw new UserApiError(400, 'invalid_session');
    const users = db();
    const base = baseUrl(c, config);
    let signup = await users.paidSignupOf(sessionId);
    if (signup === undefined) {
      const stripe = stripeOf(deps, config);
      let session: CheckoutSession;
      try {
        session = await stripe.get<CheckoutSession>(`/checkout/sessions/${encodeURIComponent(sessionId)}`);
      } catch (err) {
        if (err instanceof StripeError && err.status === 404) throw new UserApiError(404, 'unknown_session');
        return stripeFailure(err);
      }
      if (session.status !== 'complete' || session.metadata?.signup !== '1') throw new UserApiError(409, 'payment_incomplete');
      const recorded = await recordSignup(stripe, users, { ...session, id: sessionId });
      if (recorded === undefined) throw new UserApiError(409, 'payment_incomplete');
      signup = recorded.signup;
      // L'e-mail part aussi d'ici si le webhook n'est pas encore passé ; un échec n'empêche pas l'inscription.
      await mailSignupLink(deps, users, base, sessionId, signup).catch((err: unknown) => {
        console.error('[billing] e-mail du lien d inscription non envoyé', err instanceof Error ? err.name : 'inconnu');
      });
    }
    return c.redirect(signup.claimed ? `${base}/` : signupLink(base, signup.inviteCode), 303);
  });
}

/**
 * Après une inscription avec un lien payé : le compte a repris le client et l'abonnement Stripe (même transaction).
 * Rattache l'abonnement au compte chez Stripe (metadata) et relit son état. Sans lien payé ou sans Stripe : rien.
 * Un échec de Stripe est journalisé seulement (le webhook suivant retrouve le compte par son client).
 */
export async function linkPaidSignup(deps: AppDeps, users: UserRepo, accountId: string): Promise<void> {
  const config = billingConfig();
  if (config === undefined) return;
  const state = await users.billingOf(accountId);
  if (state.subscriptionId === null || state.firstPaidAt !== null) return;
  try {
    const stripe = stripeOf(deps, config);
    const sub = await stripe.post<StripeSubscription>(`/subscriptions/${encodeURIComponent(state.subscriptionId)}`, { metadata: { account_id: accountId } });
    await applyStripeSubscription(users, accountId, sub);
    // Sans essai payant, la première facture annuelle a pu être payée avant le compte : c'est le premier paiement.
    if (sub.metadata?.paid_trial !== '1' && sub.status === 'active') await users.recordBillingFirstPayment(accountId, config.referralRewardMonths, nowIso());
  } catch (err) {
    console.error('[billing] rattachement de l abonnement payé au nouveau compte', err instanceof StripeError ? err.code : 'inconnu');
  }
}

/** Enregistre la réponse de Stripe à une modification d'abonnement (même forme que syncSubscription). */
async function applyStripeSubscription(users: UserRepo, accountId: string, sub: StripeSubscription): Promise<void> {
  await users.applyBillingSubscription(
    accountId,
    {
      customerId: sub.customer,
      subscriptionId: sub.id,
      status: sub.status,
      paidUntil: iso(periodEnd(sub)),
      cancelAtPeriodEnd: sub.cancel_at_period_end === true,
    },
    nowIso(),
  );
}

/**
 * Suppression d'un compte sur le service en ligne : son abonnement Stripe est arrêté tout de suite (plus aucun
 * prélèvement). Sans abonnement en cours, ou sur un serveur auto-hébergé, ne fait rien. Lève 502 si Stripe ne répond
 * pas : le compte n'est alors pas supprimé, pour ne jamais laisser un abonnement payant sans compte.
 */
export async function cancelBillingForDeletion(deps: AppDeps, users: UserRepo, accountId: string): Promise<void> {
  const config = billingConfig();
  if (config === undefined) return;
  const state = await users.billingOf(accountId);
  if (state.subscriptionId === null || state.status === null || state.status === 'canceled' || state.status === 'incomplete_expired') return;
  try {
    await stripeOf(deps, config).del(`/subscriptions/${encodeURIComponent(state.subscriptionId)}`);
  } catch (err) {
    // Déjà supprimé chez Stripe : rien à arrêter.
    if (err instanceof StripeError && err.status === 404) return;
    stripeFailure(err);
  }
}

/** Chemin du webhook Stripe (à déclarer dans le tableau de bord Stripe). */
const STRIPE_WEBHOOK_PATH = '/billing/stripe/webhook';

/** Webhook Stripe : signature vérifiée, événement traité une seule fois ; une erreur rend 500 pour que Stripe renvoie. */
export function registerBillingWebhook(app: App, deps: AppDeps, backend: UserBackend): void {
  app.post(STRIPE_WEBHOOK_PATH, async (c) => {
    c.header('Cache-Control', 'no-store');
    const config = billingConfig();
    if (config?.webhookSecret === undefined) return sendJson(c, { error: 'billing_disabled' }, 503);
    const raw = c.get('rawBody');
    if (raw === undefined || !(await verifyStripeSignature(c.req.header('stripe-signature'), raw, config.webhookSecret))) {
      return sendJson(c, { error: 'invalid_signature' }, 400);
    }
    const event = c.get('body') as StripeEvent | undefined;
    if (!isRecord(event) || typeof event.id !== 'string' || typeof event.type !== 'string' || !isRecord(event.data) || !isRecord(event.data.object)) {
      return sendJson(c, { error: 'invalid_event' }, 400);
    }
    const users = backend.users();
    if (!(await users.markBillingEvent(event.id, nowIso()))) return sendJson(c, { received: true, duplicate: true });
    try {
      await handleEvent(event, stripeOf(deps, config), users, config, deps);
    } catch (err) {
      await users.unmarkBillingEvent(event.id).catch(() => undefined);
      console.error('[billing] événement non traité', event.type, err instanceof StripeError ? err.code : err instanceof Error ? err.name : 'inconnu');
      return sendJson(c, { error: 'retry' }, 500);
    }
    return sendJson(c, { received: true });
  });
}
