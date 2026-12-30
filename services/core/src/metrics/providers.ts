export const DAY_MS = 24 * 3600_000;
const PROVIDER_DAYS = 30;

export const PROVIDERS = ['tmdb', 'tvdb', 'openrouter', 'cinemeta', 'mdblist', 'fanart', 'rows'] as const;
export type ProviderName = (typeof PROVIDERS)[number];

const PROVIDER_EVENTS = ['call', 'l1hit', 'l2hit', 'stale', 'coalesced', 'r2hit', 'r2miss', '304'] as const;
export type ProviderEvent = (typeof PROVIDER_EVENTS)[number];

export interface ProviderRow {
  day: number;
  provider: ProviderName;
  event: ProviderEvent;
  value: number;
}

export const dayOf = (at: number): number => Math.floor(at / DAY_MS) * DAY_MS;

export const providerWindowStart = (now: number): number => dayOf(now) - (PROVIDER_DAYS - 1) * DAY_MS;

export const isProvider = (value: unknown): value is ProviderName => (PROVIDERS as readonly unknown[]).includes(value);
export const isProviderEvent = (value: unknown): value is ProviderEvent => (PROVIDER_EVENTS as readonly unknown[]).includes(value);

const keyOf = (row: Pick<ProviderRow, 'day' | 'provider' | 'event'>): string => `${row.day}|${row.provider}|${row.event}`;

export function addProviderRow(table: Map<string, ProviderRow>, row: ProviderRow): void {
  const key = keyOf(row);
  const existing = table.get(key);
  if (existing === undefined) table.set(key, { ...row });
  else existing.value += row.value;
}

export const HOUR_MS = 3600_000;
export const HEALTH_HOURS = 8 * 24;

export const hourOf = (at: number): number => Math.floor(at / HOUR_MS) * HOUR_MS;

export const healthWindowStart = (now: number): number => hourOf(now) - (HEALTH_HOURS - 1) * HOUR_MS;

const PROVIDER_HOSTS: Readonly<Record<string, ProviderName>> = {
  'api.themoviedb.org': 'tmdb',
  'api.thetvdb.com': 'tvdb',
  'api4.thetvdb.com': 'tvdb',
  'openrouter.ai': 'openrouter',
  'v3-cinemeta.strem.io': 'cinemeta',
  'api.mdblist.com': 'mdblist',
  'webservice.fanart.tv': 'fanart',
};

export function providerOfUrl(url: string): ProviderName | undefined {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return Object.hasOwn(PROVIDER_HOSTS, host) ? PROVIDER_HOSTS[host] : undefined;
  } catch {
    return undefined;
  }
}

export interface ProviderHourRow {
  hour: number;
  provider: ProviderName;
  ok: number;
  fail: number;
  lastFailAt: number | null;
  latency: number[];
}

export function addProviderHourRow(table: Map<string, ProviderHourRow>, row: ProviderHourRow): void {
  const key = `${row.hour}|${row.provider}`;
  const existing = table.get(key);
  if (existing === undefined) {
    table.set(key, { ...row, latency: [...row.latency] });
    return;
  }
  existing.ok += row.ok;
  existing.fail += row.fail;
  existing.lastFailAt = Math.max(existing.lastFailAt ?? 0, row.lastFailAt ?? 0) || null;
  existing.latency = existing.latency.map((count, index) => count + (row.latency[index] ?? 0));
}

export interface ProviderCounts {
  calls: number;
  l1Hits: number;
  l2Hits: number;
  stale: number;
  coalesced: number;
  r2Hits: number;
  r2Misses: number;
  notModified: number;
  hitRate: number | null;
  r2HitRate: number | null;
}

interface ProviderEntry extends ProviderCounts {
  provider: ProviderName;
}

interface ProviderDayEntry {
  day: string;
  providers: ProviderEntry[];
}

export interface ProviderReport {
  windowDays: number;
  from: string;
  to: string;
  byDay: ProviderDayEntry[];
  totals: ProviderEntry[];
}

type Tally = Record<ProviderEvent, number>;

const emptyTally = (): Tally => Object.fromEntries(PROVIDER_EVENTS.map((event) => [event, 0])) as Tally;

const round3 = (value: number): number => Math.round(value * 1000) / 1000;

function countsOf(tally: Tally): ProviderCounts {
  const served = tally.l1hit + tally.l2hit + tally.stale + tally.coalesced;
  const reads = served + tally.call;
  const r2Reads = tally.r2hit + tally.r2miss;
  return {
    calls: tally.call,
    l1Hits: tally.l1hit,
    l2Hits: tally.l2hit,
    stale: tally.stale,
    coalesced: tally.coalesced,
    r2Hits: tally.r2hit,
    r2Misses: tally.r2miss,
    notModified: tally['304'],
    hitRate: reads === 0 ? null : round3(served / reads),
    r2HitRate: r2Reads === 0 ? null : round3(tally.r2hit / r2Reads),
  };
}

const dateOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

export function buildProviderReport(rows: readonly ProviderRow[], now: number): ProviderReport {
  const from = providerWindowStart(now);
  const to = dayOf(now);
  const perDay = new Map<number, Map<ProviderName, Tally>>();
  const perProvider = new Map<ProviderName, Tally>();
  const tallyIn = (table: Map<ProviderName, Tally>, provider: ProviderName): Tally => {
    let tally = table.get(provider);
    if (tally === undefined) {
      tally = emptyTally();
      table.set(provider, tally);
    }
    return tally;
  };
  for (const row of rows) {
    if (row.day < from || row.day > to || !isProvider(row.provider) || !isProviderEvent(row.event)) continue;
    let day = perDay.get(row.day);
    if (day === undefined) {
      day = new Map();
      perDay.set(row.day, day);
    }
    tallyIn(day, row.provider)[row.event] += row.value;
    tallyIn(perProvider, row.provider)[row.event] += row.value;
  }
  const byName = (a: ProviderEntry, b: ProviderEntry): number => PROVIDERS.indexOf(a.provider) - PROVIDERS.indexOf(b.provider);
  const entries = (table: Map<ProviderName, Tally>): ProviderEntry[] =>
    [...table.entries()].map(([provider, tally]) => ({ provider, ...countsOf(tally) })).sort(byName);
  return {
    windowDays: PROVIDER_DAYS,
    from: dateOf(from),
    to: dateOf(to),
    byDay: [...perDay.entries()]
      .sort((x, y) => x[0] - y[0])
      .map(([day, table]) => ({ day: dateOf(day), providers: entries(table) })),
    totals: entries(perProvider),
  };
}
