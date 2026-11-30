import { runtimeEnv } from '../platform/index.js';

/**
 * Réglages de l'abonnement de soutien (variables d'environnement, lues à la demande). Sans STRIPE_SECRET_KEY ni
 * STRIPE_PRICE_ID, l'abonnement est désactivé : tout compte a accès au service (serveur auto-hébergé).
 */
export interface BillingConfig {
  /** Clé secrète Stripe (sk_test_… ou sk_live_…). Ne jamais journaliser. */
  secretKey: string;
  /** Prix annuel récurrent (price_…). */
  priceId: string;
  /** Secret de signature du webhook (whsec_…) ; absent, le webhook répond 503. */
  webhookSecret: string | undefined;
  /** Coupon de bienvenue des filleuls (50 % pendant 12 mois : la première année à moitié prix). Absent : pas de remise. */
  referralCouponId: string | undefined;
  /** Accès libre pour tous jusqu'à cette date (ISO) : période de transition au lancement. */
  freeUntil: string | undefined;
  /** Mois offerts au parrain par filleul qui paie. */
  referralRewardMonths: number;
  /** TVA calculée par Stripe Tax (STRIPE_AUTOMATIC_TAX=1). */
  automaticTax: boolean;
  /** Adresse publique de l'app (retours de Stripe Checkout et du portail). */
  publicUrl: string | undefined;
  /**
   * Prix ponctuel de l'essai payant (price_…, 0,50 €) : payé à l'inscription, puis `trialDays` jours d'essai avant le
   * premier prélèvement annuel. Absent : pas d'essai, le prix annuel est prélevé tout de suite.
   */
  trialPriceId: string | undefined;
  /** Durée de l'essai payant, en jours (LASTADDON_TRIAL_DAYS, 2 par défaut : 48 h). */
  trialDays: number;
  /** Configuration du portail client (bpc_…, STRIPE_PORTAL_CONFIGURATION_ID). Absente : celle par défaut du compte. */
  portalConfigurationId: string | undefined;
  /**
   * Clé publiable Stripe (pk_live_… ou pk_test_…, STRIPE_PUBLISHABLE_KEY, publique par nature) : active la page de
   * paiement du site (laststream.app/paiement/). Absente : le site renvoie vers Stripe Checkout hébergé.
   */
  publishableKey?: string;
  /** Site public (LASTADDON_SITE_URL, https://laststream.app par défaut) : retour d'un paiement sans compte abandonné. */
  siteUrl?: string;
}

const DEFAULT_REWARD_MONTHS = 6;
const DEFAULT_TRIAL_DAYS = 2;

function value(name: string): string | undefined {
  const raw = runtimeEnv().get(name)?.trim();
  return raw ? raw : undefined;
}

function isoDate(name: string): string | undefined {
  const raw = value(name);
  if (raw === undefined) return undefined;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
}

/** Configuration active, ou undefined si l'abonnement est désactivé. */
export function billingConfig(): BillingConfig | undefined {
  const secretKey = value('STRIPE_SECRET_KEY');
  const priceId = value('STRIPE_PRICE_ID');
  if (secretKey === undefined || priceId === undefined) return undefined;
  const months = Number(value('LASTADDON_REFERRAL_REWARD_MONTHS'));
  const trialDays = Number(value('LASTADDON_TRIAL_DAYS'));
  return {
    secretKey,
    priceId,
    webhookSecret: value('STRIPE_WEBHOOK_SECRET'),
    referralCouponId: value('STRIPE_REFERRAL_COUPON_ID'),
    freeUntil: isoDate('LASTADDON_BILLING_FREE_UNTIL'),
    referralRewardMonths: Number.isInteger(months) && months >= 0 && months <= 24 ? months : DEFAULT_REWARD_MONTHS,
    automaticTax: value('STRIPE_AUTOMATIC_TAX') === '1',
    publicUrl: value('LASTADDON_PUBLIC_URL'),
    trialPriceId: value('STRIPE_TRIAL_PRICE_ID'),
    trialDays: Number.isInteger(trialDays) && trialDays >= 1 && trialDays <= 30 ? trialDays : DEFAULT_TRIAL_DAYS,
    portalConfigurationId: value('STRIPE_PORTAL_CONFIGURATION_ID'),
    siteUrl: value('LASTADDON_SITE_URL') ?? 'https://laststream.app',
    publishableKey: /^pk_(live|test)_[A-Za-z0-9]{10,}$/.test(value('STRIPE_PUBLISHABLE_KEY') ?? '') ? value('STRIPE_PUBLISHABLE_KEY') : undefined,
  };
}

/**
 * Forum communautaire actif : service en ligne seulement, c'est-à-dire abonnement de soutien configuré, ou
 * LASTADDON_COMMUNITY=1 (le service en ligne avant la mise en route de Stripe). Un serveur auto-hébergé n'a ni l'un ni
 * l'autre : le forum y reste désactivé.
 */
export function communityEnabled(): boolean {
  return billingConfig() !== undefined || value('LASTADDON_COMMUNITY') === '1';
}
