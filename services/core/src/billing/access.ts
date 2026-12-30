import { currentFlags } from '../flags/flags.js';
import type { BillingConfig } from './config.js';

export interface BillingState {
  customerId: string | null;
  subscriptionId: string | null;
  status: string | null;
  paidUntil: string | null;
  cancelAtPeriodEnd: boolean;
  compUntil: string | null;
  firstPaidAt: string | null;
}

export const EMPTY_BILLING: BillingState = {
  customerId: null,
  subscriptionId: null,
  status: null,
  paidUntil: null,
  cancelAtPeriodEnd: false,
  compUntil: null,
  firstPaidAt: null,
};

const LIVE_STATUSES: ReadonlySet<string> = new Set(['active', 'trialing', 'past_due']);
const GRACE_MS = 3 * 24 * 3600 * 1000;

const after = (iso: string | null | undefined, nowMs: number, slackMs = 0): boolean =>
  iso != null && Date.parse(iso) + slackMs > nowMs;

export type AccessReason = 'disabled' | 'owner' | 'free' | 'comp' | 'paid' | 'beta' | null;

export function accessReason(config: BillingConfig | undefined, isOwner: boolean, state: BillingState, nowMs: number): AccessReason {
  if (config === undefined) return 'disabled';
  if (isOwner) return 'owner';
  if (state.status !== null && LIVE_STATUSES.has(state.status) && after(state.paidUntil, nowMs, GRACE_MS)) return 'paid';
  if (after(state.compUntil, nowMs)) return 'comp';
  if (currentFlags().beta) return 'beta';
  if (after(config.freeUntil, nowMs)) return 'free';
  return null;
}

export function accessUntil(config: BillingConfig | undefined, state: BillingState): string | null {
  const dates = [state.status !== null && LIVE_STATUSES.has(state.status) ? state.paidUntil : null, state.compUntil, config?.freeUntil ?? null]
    .filter((d): d is string => d !== null)
    .sort();
  return dates.at(-1) ?? null;
}

const EXEMPT: readonly { method: string; path: RegExp }[] = [
  { method: 'GET', path: /^\/user\/me\/?$/ },
  { method: 'POST', path: /^\/user\/(refresh|logout|logout-all|password)\/?$/ },
  { method: 'DELETE', path: /^\/user\/account\/?$/ },
  { method: '*', path: /^\/user\/billing(\/.*)?$/ },
  { method: '*', path: /^\/user\/forum(\/.*)?$/ },
  { method: 'GET', path: /^\/user\/profiles\/?$/ },
  { method: 'POST', path: /^\/user\/profiles\/?$/ },
  { method: 'POST', path: /^\/user\/profiles\/[^/]+\/(unlock|lock)\/?$/ },
  { method: '*', path: /^\/admin(\/.*)?$/ },
];

export function isAccessExempt(method: string, path: string): boolean {
  return EXEMPT.some((rule) => (rule.method === '*' || rule.method === method) && rule.path.test(path));
}

export function addMonths(iso: string, months: number): string {
  const date = new Date(iso);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString();
}
