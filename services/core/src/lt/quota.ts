export type QuotaPeriod = 'day' | 'month';

export interface QuotaGate {
  take(provider: string, budget: number, period?: QuotaPeriod): Promise<boolean>;
}

export const MDBLIST_DAILY_BUDGET_DEFAULT = 800;

export function parseDailyBudget(raw: string | undefined): number {
  if (raw === undefined) return MDBLIST_DAILY_BUDGET_DEFAULT;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return MDBLIST_DAILY_BUDGET_DEFAULT;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : MDBLIST_DAILY_BUDGET_DEFAULT;
}

export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function utcMonth(ms: number): string {
  return new Date(ms).toISOString().slice(0, 7);
}

export function quotaPeriodKey(ms: number, period: QuotaPeriod = 'day'): string {
  return period === 'month' ? utcMonth(ms) : utcDay(ms);
}

export function msUntilNextUtcDay(ms: number): number {
  const date = new Date(ms);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1) - ms;
}

export function memoryQuotaGate(now: () => number = Date.now): QuotaGate {
  const counts = new Map<string, { day: string; used: number }>();
  return {
    take(provider, budget, period = 'day') {
      const day = quotaPeriodKey(now(), period);
      const slot = `${period}:${provider}`;
      const current = counts.get(slot);
      const used = current !== undefined && current.day === day ? current.used : 0;
      if (used + 1 > budget) return Promise.resolve(false);
      counts.set(slot, { day, used: used + 1 });
      return Promise.resolve(true);
    },
  };
}
