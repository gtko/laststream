export const SCHEMA_VERSION = 2;

export const SUPPORTED_LANGS = ['fr-FR', 'en-US'] as const;
export type Lang = (typeof SUPPORTED_LANGS)[number];

const LANG_ALIASES: ReadonlyMap<string, Lang> = new Map<string, Lang>([
  ['fr', 'fr-FR'],
  ['fr-fr', 'fr-FR'],
  ['en', 'en-US'],
  ['en-us', 'en-US'],
]);

export function resolveLang(input?: string): Lang {
  if (typeof input !== 'string') return 'fr-FR';
  return LANG_ALIASES.get(input.toLowerCase()) ?? 'fr-FR';
}

export type MetaKind = 'movie' | 'tv';
export type MetaId = number | string;

export function fichePrefix(kind: MetaKind, id: MetaId): string {
  return `meta/v2/${kind}/${id}/`;
}

export function baseKey(kind: MetaKind, id: MetaId): string {
  return `${fichePrefix(kind, id)}base.json`;
}

export function l10nKey(kind: MetaKind, id: MetaId, lang: Lang): string {
  return `${fichePrefix(kind, id)}l10n/${lang}.json`;
}

export function ratingsKey(kind: MetaKind, id: MetaId): string {
  return `${fichePrefix(kind, id)}ratings.json`;
}

export function seasonKey(id: MetaId, season: number, lang: Lang): string {
  return `${fichePrefix('tv', id)}s${season}/${lang}.json`;
}

export function legacyKey(kind: MetaKind, id: MetaId): string {
  return `meta/${kind === 'tv' ? 'series' : 'movie'}/${id}.json`;
}

export interface Subject {
  kind: MetaKind;
  status?: string;
  releaseDate?: string | null;
  nextAirDate?: string | null;
  lastAirDate?: string | null;
  ended?: boolean;
  partial?: boolean;
}

export type MetaLayer = 'base' | 'l10n' | 'ratings' | 'season';
type FicheLayer = Exclude<MetaLayer, 'season'>;
type Durations = Record<FicheLayer, number>;

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const ENDED_STATUSES: ReadonlySet<string> = new Set(['Ended', 'Canceled']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const durations = (base: number, l10n: number, ratings: number): Durations => ({ base, l10n, ratings });

const PARTIAL = durations(HOUR, HOUR, DAY);
const SETTLED = durations(180 * DAY, 180 * DAY, 30 * DAY);
const RECENT_MOVIE = durations(7 * DAY, 30 * DAY, DAY);
const MATURE_MOVIE = durations(30 * DAY, 90 * DAY, 7 * DAY);

const RATINGS_FRESH_MS = HOUR;
const RATINGS_RECENT_MS = DAY;
const RATINGS_SETTLED_MS = 30 * DAY;
export function ratingsTtlFor(released: string | null | undefined, now: number): number {
  const time = typeof released === 'string' ? Date.parse(released) : NaN;
  if (!Number.isFinite(time)) return RATINGS_RECENT_MS;
  const age = now - time;
  if (age < 30 * DAY) return RATINGS_FRESH_MS;
  if (age <= 182 * DAY) return RATINGS_RECENT_MS;
  return RATINGS_SETTLED_MS;
}

function dayMs(value: string | null | undefined): number | undefined {
  if (typeof value !== 'string' || !DATE.test(value)) return undefined;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : undefined;
}

function isEnded(s: Subject): boolean {
  return s.ended === true || (s.status !== undefined && ENDED_STATUSES.has(s.status));
}

export function ttlMs(layer: MetaLayer, subject: Subject, now: number): number {
  if (subject.kind === 'movie') return movieTtl(layer === 'season' ? 'base' : layer, subject, now);
  return seriesTtl(layer, subject, now);
}

function movieTtl(layer: FicheLayer, s: Subject, now: number): number {
  const released = dayMs(s.releaseDate);
  if (released === undefined || released > now) return unreleasedTtl(layer, s, released, now);
  if (s.partial === true) return PARTIAL[layer];
  if (layer === 'ratings') return ratingsTtlFor(s.releaseDate, now);
  const age = now - released;
  if (age < 90 * DAY) return RECENT_MOVIE[layer];
  if (age <= 365 * DAY) return MATURE_MOVIE[layer];
  return SETTLED[layer];
}

function unreleasedTtl(layer: FicheLayer, s: Subject, released: number | undefined, now: number): number {
  if (layer === 'ratings') return 0;
  if (s.partial === true) return HOUR;
  return unreleasedBase(released, now);
}

function unreleasedBase(released: number | undefined, now: number): number {
  if (released === undefined) return 7 * DAY;
  const cap = released - now < 30 * DAY ? 7 * DAY : 30 * DAY;
  return Math.max(HOUR, Math.min(released + DAY - now, cap));
}

function seriesTtl(layer: MetaLayer, s: Subject, now: number): number {
  if (layer === 'season') return seasonTtl(s, now);
  if (s.partial === true) return PARTIAL[layer];
  if (isEnded(s)) return SETTLED[layer];
  if (layer === 'base') return nextAirTtl(s.nextAirDate, now);
  return layer === 'l10n' ? 30 * DAY : 7 * DAY;
}

function nextAirTtl(nextAirDate: string | null | undefined, now: number): number {
  const next = dayMs(nextAirDate);
  if (next === undefined) return 14 * DAY;
  return Math.min(30 * DAY, Math.max(6 * HOUR, next + 6 * HOUR - now));
}

function seasonTtl(s: Subject, now: number): number {
  if (s.partial === true) return HOUR;
  const last = dayMs(s.lastAirDate);
  const notAiring = isEnded(s) || dayMs(s.nextAirDate) === undefined;
  if (last !== undefined && last + 30 * DAY < now && notAiring) return 180 * DAY;
  return seriesTtl('base', s, now);
}

export function staleCapMs(ttl: number): number {
  return Math.min(ttl, 30 * DAY);
}

export type Freshness = 'fresh' | 'stale' | 'dead';

export function freshness(expiresAt: number, ttl: number, now: number): Freshness {
  if (now < expiresAt) return 'fresh';
  if (now < expiresAt + staleCapMs(ttl)) return 'stale';
  return 'dead';
}
