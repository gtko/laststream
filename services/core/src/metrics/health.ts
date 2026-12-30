import { quantile } from './core.js';
import { HOUR_MS, healthWindowStart, hourOf, isProvider, PROVIDERS, type ProviderHourRow, type ProviderName } from './providers.js';

export const HEALTH_WINDOW_HOURS = 24;
const OK_RATE = 0.98;
const DEGRADED_RATE = 0.9;
export const DOWN_MIN_CALLS = 5;

export type ProviderStatus = 'ok' | 'degraded' | 'down' | 'unknown';

export interface ProviderHealth {
  successRate: number | null;
  p95: number | null;
  spark: (number | null)[];
  lastFailureAt: string | null;
  status: ProviderStatus;
}

const round3 = (value: number): number => Math.round(value * 1000) / 1000;

export function providerStatus(ok: number, fail: number): ProviderStatus {
  const calls = ok + fail;
  if (calls === 0) return 'unknown';
  const rate = ok / calls;
  if (rate >= OK_RATE) return 'ok';
  if (rate >= DEGRADED_RATE) return 'degraded';
  return calls >= DOWN_MIN_CALLS ? 'down' : 'degraded';
}

function healthOf(rows: readonly ProviderHourRow[], now: number): ProviderHealth {
  const current = hourOf(now);
  const windowStart = current - (HEALTH_WINDOW_HOURS - 1) * HOUR_MS;
  let ok = 0;
  let fail = 0;
  let lastFailAt = 0;
  const latency: number[] = [];
  const perHour = new Map<number, { ok: number; fail: number }>();
  for (const row of rows) {
    lastFailAt = Math.max(lastFailAt, row.lastFailAt ?? 0);
    if (row.hour < windowStart || row.hour > current) continue;
    ok += row.ok;
    fail += row.fail;
    row.latency.forEach((count, index) => {
      latency[index] = (latency[index] ?? 0) + count;
    });
    const hour = perHour.get(row.hour) ?? { ok: 0, fail: 0 };
    hour.ok += row.ok;
    hour.fail += row.fail;
    perHour.set(row.hour, hour);
  }
  const spark: (number | null)[] = [];
  for (let index = 0; index < HEALTH_WINDOW_HOURS; index += 1) {
    const hour = perHour.get(windowStart + index * HOUR_MS);
    spark.push(hour === undefined || hour.ok + hour.fail === 0 ? null : round3(hour.ok / (hour.ok + hour.fail)));
  }
  const calls = ok + fail;
  return {
    successRate: calls === 0 ? null : round3(ok / calls),
    p95: quantile(latency, 0.95),
    spark,
    lastFailureAt: lastFailAt > 0 ? new Date(lastFailAt).toISOString() : null,
    status: providerStatus(ok, fail),
  };
}

export function buildProviderHealth(rows: readonly ProviderHourRow[], now: number): Record<ProviderName, ProviderHealth> {
  const from = healthWindowStart(now);
  const to = hourOf(now);
  const byProvider = new Map<ProviderName, ProviderHourRow[]>();
  for (const row of rows) {
    if (!isProvider(row.provider) || row.hour < from || row.hour > to) continue;
    const list = byProvider.get(row.provider);
    if (list === undefined) byProvider.set(row.provider, [row]);
    else list.push(row);
  }
  return Object.fromEntries(PROVIDERS.map((provider) => [provider, healthOf(byProvider.get(provider) ?? [], now)])) as Record<
    ProviderName,
    ProviderHealth
  >;
}
