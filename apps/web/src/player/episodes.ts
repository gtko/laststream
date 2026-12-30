import { episodeParts, partLabel, type EpisodePart } from '../data/episodeParts';
import { t as tr } from '../i18n';

export interface EpisodeInfo {
  episode: number;
  name: string;
  runtime: number | null;
  overview: string;
  still: string;
  airDate: string;
  aired: boolean;
  playable: boolean;
  streamId?: string;
  part?: EpisodePart;
  filler?: EpisodeFiller;
}

type EpisodeFiller = 'filler' | 'recap';

export interface SeasonInfo {
  season: number;
  count: number;
}

export interface CanonicalSeries {
  seasons: SeasonInfo[];
  episodes: Map<number, EpisodeInfo[]>;
}

export const localDay = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

const SOON_WINDOW_DAYS = 14;

export function isAired(airDate: string, today: string = localDay(new Date())): boolean {
  return !airDate || airDate <= today;
}

function daysUntil(airDate: string, today: string = localDay(new Date())): number | null {
  if (!ISO_DAY.test(airDate) || !ISO_DAY.test(today)) return null;
  const diff = Math.round((Date.parse(airDate) - Date.parse(today)) / DAY_MS);
  return Number.isFinite(diff) ? diff : null;
}

export function playableSoon(airDate: string, today: string = localDay(new Date())): boolean {
  const d = daysUntil(airDate, today);
  return d !== null && d >= 1 && d <= SOON_WINDOW_DAYS;
}

export function isPlayable(airDate: string, today: string = localDay(new Date())): boolean {
  return isAired(airDate, today) || playableSoon(airDate, today);
}

export function autoNextEpisode(
  next: { season: number; episode: number } | null, episodes: ReadonlyMap<number, readonly EpisodeInfo[]>, skipFillers = false,
): { season: number; episode: number } | null {
  if (!next) return null;
  const info = (episodes.get(next.season) ?? []).find((e) => e.episode === next.episode);
  if (info && skipFillers && info.filler) return nextCanon(next, episodes);
  return !info || info.aired ? next : null;
}

function nextCanon(
  from: { season: number; episode: number }, episodes: ReadonlyMap<number, readonly EpisodeInfo[]>,
): { season: number; episode: number } | null {
  for (const season of [...episodes.keys()].sort((a, b) => a - b)) {
    if (season < from.season) continue;
    for (const e of episodes.get(season) ?? []) {
      if (season === from.season && e.episode < from.episode) continue;
      if (e.filler) continue;
      return e.aired ? { season, episode: e.episode } : null;
    }
  }
  return null;
}

export function fillerKinds(resp: unknown): Map<string, EpisodeFiller> {
  const out = new Map<string, EpisodeFiller>();
  const list = (resp as { fillers?: unknown } | null)?.fillers;
  if (!Array.isArray(list)) return out;
  for (const raw of list) {
    const f = raw as { season?: unknown; episode?: unknown; kind?: unknown } | null;
    if (!f || typeof f.season !== 'number' || typeof f.episode !== 'number' || (f.kind !== 'filler' && f.kind !== 'recap')) continue;
    out.set(f.season + ':' + f.episode, f.kind);
  }
  return out;
}

export function applyFillers(episodes: ReadonlyMap<number, readonly EpisodeInfo[]>, resp: unknown): void {
  for (const [key, kind] of fillerKinds(resp)) {
    const [season = 0, episode] = key.split(':').map(Number);
    const info = episodes.get(season)?.find((e) => e.episode === episode);
    if (info) info.filler = kind;
  }
}

export function markParts(list: EpisodeInfo[]): EpisodeInfo[] {
  episodeParts(list).forEach((part, i) => { const ep = list[i]; if (part && ep) ep.part = part; });
  return list;
}

export function nextPart(episodes: readonly EpisodeInfo[] | undefined, episode: number): EpisodeInfo | null {
  const cur = episodes?.find((e) => e.episode === episode);
  if (!cur?.part || cur.part.index >= cur.part.total) return null;
  const next = episodes!.find((e) => e.episode === episode + 1);
  return next?.part && next.part.index === cur.part.index + 1 ? next : null;
}

export function nextCardLabels(continues: boolean, next: Pick<EpisodeInfo, 'part'> | undefined): { kicker: string; playLabel: string } {
  const part = next?.part;
  if (!part) return { kicker: '', playLabel: '' };
  return continues
    ? { kicker: `${partLabel(part)} ${tr('· suite de l’émission')}`, playLabel: `${tr('Lire la partie')} ${part.index}` }
    : { kicker: `${tr('Épisode suivant ·')} ${partLabel(part)}`, playLabel: '' };
}

export function normalizeCanonical(resp: unknown, today: string = localDay(new Date())): CanonicalSeries | null {
  const r = resp as { seasons?: unknown; episodes?: unknown } | null;
  if (!r || !Array.isArray(r.episodes) || !r.episodes.length) return null;
  const episodes = new Map<number, EpisodeInfo[]>();
  for (const raw of r.episodes) {
    const e = raw as { season?: unknown; episode?: unknown; name?: unknown; overview?: unknown; airDate?: unknown; runtime?: unknown; still?: unknown; streamId?: unknown } | null;
    if (!e || typeof e.season !== 'number' || typeof e.episode !== 'number' || e.season < 1) continue;
    const airDate = typeof e.airDate === 'string' ? e.airDate : '';
    const list = episodes.get(e.season) ?? [];
    list.push({
      episode: e.episode, name: typeof e.name === 'string' ? e.name : '', runtime: typeof e.runtime === 'number' ? e.runtime : null,
      overview: typeof e.overview === 'string' ? e.overview : '', still: typeof e.still === 'string' ? e.still : '', airDate,
      aired: isAired(airDate, today), playable: isPlayable(airDate, today),
      ...(typeof e.streamId === 'string' && e.streamId !== '' ? { streamId: e.streamId } : {}),
    });
    episodes.set(e.season, list);
  }
  episodes.forEach((list) => list.sort((a, b) => a.episode - b.episode));
  episodes.forEach(markParts);
  const seasons = [...episodes.entries()].map(([season, list]) => ({ season, count: list.length })).sort((a, b) => a.season - b.season);
  return seasons.length ? { seasons, episodes } : null;
}

export function filterEpisodes(list: readonly EpisodeInfo[], query: string): EpisodeInfo[] {
  const strip = (t: string): string => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const q = strip(query.trim());
  if (!q) return [...list];
  const num = /^(?:e|ep|episode)?\s*(\d+)$/.exec(q);
  return list.filter((e) => (num ? e.episode === Number(num[1]) : strip(e.name).includes(q) || strip(e.overview).includes(q)));
}

export function firstUnseen(
  seasons: readonly SeasonInfo[], episodes: ReadonlyMap<number, readonly EpisodeInfo[]>, fromSeason: number, seen: (season: number, episode: number) => boolean,
  skipFillers = false,
): { season: number; episode: number } | null {
  for (const s of [...seasons].sort((a, b) => a.season - b.season)) {
    if (s.season < fromSeason) continue;
    for (const e of episodes.get(s.season) ?? []) {
      if (e.playable && !(skipFillers && e.filler) && !seen(s.season, e.episode)) return { season: s.season, episode: e.episode };
    }
  }
  return null;
}
