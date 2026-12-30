import { pad2 } from './format';
import { t as tr, intlLocale } from '../i18n';
import { lastOf } from './arrays';

export interface CalEvent {
  date: string;
  kind: 'episode' | 'movie' | 'person' | 'airing';
  key: string;
  title: string;
  poster: string;
  label: string;
  count?: number;
  season?: number;
  episode?: number;
  epTitle?: string;
  backdrop?: string;
  start?: number;
  showId?: number;
  channelId?: string | null;
}

export const isoDate = (y: number, m: number, d: number): string => `${y}-${pad2(m)}-${pad2(d)}`;

export function monthGrid(year: number, month: number): Array<Array<{ date: string; inMonth: boolean }>> {
  const first = new Date(year, month - 1, 1);
  const lead = (first.getDay() + 6) % 7;
  const start = new Date(year, month - 1, 1 - lead);
  const days = Math.ceil((lead + new Date(year, month, 0).getDate()) / 7) * 7;
  const weeks: Array<Array<{ date: string; inMonth: boolean }>> = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    if (i % 7 === 0) weeks.push([]);
    lastOf(weeks)?.push({ date: isoDate(d.getFullYear(), d.getMonth() + 1, d.getDate()), inMonth: d.getMonth() === month - 1 });
  }
  return weeks;
}

export const episodeLabel = (season: number, episode: number): string => `S${season} É${episode}`;

function releaseLabel(type: number): string {
  if (type === 1 || type === 2 || type === 3) return tr('Au cinéma');
  if (type === 4) return tr('En streaming');
  if (type === 5) return tr('En DVD / Blu-ray');
  return tr('À la télévision');
}

interface ReleaseResult {
  iso_3166_1: string;
  release_dates: Array<{ type: number; release_date: string }>;
}

export function movieReleases(results: ReleaseResult[] | undefined, region: string, fallback?: string): Array<{ date: string; label: string }> {
  const country = (results ?? []).find((r) => r.iso_3166_1 === region);
  const best = new Map<string, string>();
  (country?.release_dates ?? []).forEach((r) => {
    const date = String(r.release_date || '').slice(0, 10);
    if (!date) return;
    const label = releaseLabel(r.type);
    if (!best.has(label) || date < best.get(label)!) best.set(label, date);
  });
  if (!best.size && fallback) return [{ date: fallback.slice(0, 10), label: tr('Au cinéma') }];
  return [...best].map(([label, date]) => ({ label, date })).sort((a, b) => a.date.localeCompare(b.date));
}

export function groupByDate(events: CalEvent[]): Map<string, CalEvent[]> {
  const map = new Map<string, CalEvent[]>();
  [...events].sort((a, b) => a.date.localeCompare(b.date) || (a.start ?? 0) - (b.start ?? 0) || a.title.localeCompare(b.title, intlLocale())).forEach((e) => {
    (map.get(e.date) ?? map.set(e.date, []).get(e.date)!).push(e);
  });
  return map;
}

export function mergeEpisodes(events: CalEvent[]): CalEvent[] {
  const out: CalEvent[] = [];
  const idx = new Map<string, CalEvent>();
  events.forEach((e) => {
    if (e.kind !== 'episode') { out.push(e); return; }
    const k = e.date + e.key;
    const cur = idx.get(k);
    if (!cur) { const c = { ...e, count: 1 }; idx.set(k, c); out.push(c); }
    else {
      cur.count = (cur.count ?? 1) + 1;
      cur.label = cur.label.replace(/ É\d+(?:–É\d+)?$/, '') + ' É' + (cur.label.match(/É(\d+)/)?.[1] ?? '') + '–É' + (e.label.match(/É(\d+)/)?.[1] ?? '');
    }
  });
  return out;
}

export type CalKind = 'movie' | 'tv' | 'airing' | 'person';

export const CAL_KINDS: ReadonlyArray<{ key: CalKind; label: string; name: string }> = [
  { key: 'movie', label: tr('Films'), name: tr('Film') },
  { key: 'tv', label: tr('Séries'), name: tr('Série') },
  { key: 'airing', label: 'TV', name: 'TV' },
  { key: 'person', label: tr('Personnes'), name: tr('Personne') },
];

export const kindOfEvent = (e: Pick<CalEvent, 'kind'>): CalKind => (e.kind === 'episode' ? 'tv' : e.kind === 'movie' ? 'movie' : e.kind === 'airing' ? 'airing' : 'person');

export function countByKind(events: ReadonlyArray<Pick<CalEvent, 'kind'>>): Record<CalKind, number> {
  const out: Record<CalKind, number> = { movie: 0, tv: 0, airing: 0, person: 0 };
  events.forEach((e) => { out[kindOfEvent(e)] += 1; });
  return out;
}

export const filterByKinds = <T extends Pick<CalEvent, 'kind'>>(events: ReadonlyArray<T>, kinds: ReadonlySet<string>): T[] => events.filter((e) => kinds.has(kindOfEvent(e)));

const DAY = 86_400_000;
const addIso = (iso: string, n: number): string => new Date(Date.parse(iso + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const monthBounds = (y: number, m: number): [string, string] => [isoDate(y, m, 1), isoDate(y, m, new Date(y, m, 0).getDate())];

export function pickSelectedDate(year: number, month: number, events: ReadonlyArray<Pick<CalEvent, 'date'>>, today: string): string {
  const [first, last] = monthBounds(year, month);
  if (today >= first && today <= last) return today;
  const dates = events.map((e) => e.date).filter((d) => d >= first && d <= last).sort();
  return dates[0] ?? first;
}

export function moveSelection(sel: string, key: string, year: number, month: number): string {
  const [first, last] = monthBounds(year, month);
  const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
  const delta = step[key];
  if (delta !== undefined) {
    const t = addIso(sel, delta);
    return t < first || t > last ? sel : t;
  }
  if (key === 'Home' || key === 'End') {
    const dow = (new Date(sel + 'T00:00:00Z').getUTCDay() + 6) % 7;
    const t = addIso(sel, key === 'Home' ? -dow : 6 - dow);
    return t < first ? first : t > last ? last : t;
  }
  return sel;
}

export function cellPreview<T>(events: ReadonlyArray<T>): { shown: T[]; more: number } {
  if (events.length <= 3) return { shown: [...events], more: 0 };
  return { shown: events.slice(0, 2), more: events.length - 2 };
}

export function dotKinds(events: ReadonlyArray<Pick<CalEvent, 'kind'>>): { shown: CalKind[]; more: boolean } {
  const kinds = CAL_KINDS.map((k) => k.key).filter((k) => events.some((e) => kindOfEvent(e) === k));
  return { shown: kinds.slice(0, 3), more: kinds.length > 3 };
}

export function dayAriaLabel(date: string, count: number): string {
  const d = new Date(date + 'T00:00:00');
  const day = d.toLocaleDateString(intlLocale(), { day: 'numeric', month: 'long' });
  return day + ', ' + (count === 0 ? tr('aucune sortie') : count + (count > 1 ? ' sorties' : ' sortie'));
}

export const dayTitle = (date: string): string => new Date(date + 'T00:00:00').toLocaleDateString(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long' });

export const initials = (title: string): string => title.split(/\s+/).filter(Boolean).map((w) => Array.from(w)[0]).join('').slice(0, 2).toUpperCase();

export function hueOf(title: string): number {
  let h = 0;
  for (const ch of title) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

export function eventStatus(e: Pick<CalEvent, 'kind' | 'date' | 'label'>, today: string, future: (iso: string) => string): { text: string; hot: boolean } {
  const time = e.kind === 'airing' ? /^\d{1,2}:\d{2}/.exec(e.label)?.[0] : undefined;
  if (e.date < today) return { text: e.kind === 'airing' ? tr('Diffusé') : tr('Sorti'), hot: false };
  if (e.date === today) {
    if (e.kind === 'airing') return { text: time ? tr('Ce soir · {time}', { time }) : tr('Ce soir'), hot: true };
    return e.kind === 'episode' ? { text: tr('Ce soir'), hot: true } : { text: tr('Aujourd’hui'), hot: false };
  }
  const when = future(e.date);
  return { text: time ? when + ' · ' + time : when, hot: false };
}

export function eventSubtitle(e: Pick<CalEvent, 'kind' | 'label' | 'epTitle' | 'count'>, hasRealEpTitle: boolean): string {
  if (e.kind === 'airing') {
    const channel = e.label.replace(/^\d{1,2}:\d{2}\s*·\s*/, '');
    return channel || e.label;
  }
  if (e.kind === 'episode' && hasRealEpTitle && e.epTitle && (e.count ?? 1) <= 1) return e.label + ' · ' + e.epTitle;
  return e.label;
}
