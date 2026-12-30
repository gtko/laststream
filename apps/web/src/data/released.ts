export interface ReleaseRegion {
  iso_3166_1: string;
  release_dates: Array<{ type: number; release_date: string }>;
}

export interface Availability {
  available: boolean;
  cinemaSince: string | null;
}

export const releasedByDate = (date: string | null | undefined, today: string): boolean => !!date && String(date).slice(0, 10) <= today;

export function hasProviders(providers: { results?: Record<string, Record<string, unknown[]>> } | null | undefined, region: string): boolean {
  const r = providers?.results?.[region];
  if (!r) return false;
  return ['flatrate', 'free', 'ads', 'rent', 'buy'].some((k) => Array.isArray(r[k]) && r[k].length > 0);
}

const day = (d: string): string => String(d).slice(0, 10);

const CINEMA_MAX_DAYS = 730;
const daysBetween = (from: string, to: string): number => (Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86_400_000;

export function movieAvailability(
  results: ReleaseRegion[] | undefined,
  region: string,
  primary: string | null | undefined,
  today: string,
  providers: boolean,
): Availability {
  const all = results ?? [];
  const own = all.find((r) => r.iso_3166_1 === region)?.release_dates ?? [];
  const usable = own.length ? own : (all.find((r) => r.iso_3166_1 === 'US')?.release_dates ?? all.flatMap((r) => r.release_dates));
  if (!usable.length) return { available: providers || releasedByDate(primary, today), cinemaSince: null };
  const digital = usable.some((r) => [4, 5, 6].includes(r.type) && day(r.release_date) <= today);
  if (providers || digital) return { available: true, cinemaSince: null };
  const theatrical = usable.filter((r) => [1, 2, 3].includes(r.type) && day(r.release_date) <= today).map((r) => day(r.release_date)).sort();
  if (theatrical[0] !== undefined && daysBetween(theatrical[0], today) > CINEMA_MAX_DAYS) return { available: true, cinemaSince: null };
  return { available: false, cinemaSince: theatrical[0] ?? null };
}
