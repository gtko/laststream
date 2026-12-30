import { runtimeEnv } from '../platform/index.js';

export interface BillingConfig {
  secretKey: string;
  priceId: string;
  webhookSecret: string | undefined;
  referralCouponId: string | undefined;
  freeUntil: string | undefined;
  referralRewardMonths: number;
  automaticTax: boolean;
  publicUrl: string | undefined;
  trialPriceId: string | undefined;
  trialDays: number;
  portalConfigurationId: string | undefined;
  publishableKey?: string;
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

export function communityEnabled(): boolean {
  return billingConfig() !== undefined || value('LASTADDON_COMMUNITY') === '1';
}
