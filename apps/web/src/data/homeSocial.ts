import type { HomeTitleProgress, MediaKind } from '@laststream/protocol/social';
import type { SocialState } from './socialStore';
import type { FriendV3 } from './socialV3Api';
import { t } from '../i18n';

export const WANT_WINDOW_MS = 30 * 24 * 3600 * 1000;
const WANT_KINDS: readonly string[] = ['listed', 'favorited'];

export interface Evening {
  id: string;
  type?: MediaKind;
  tmdbId?: number;
  startsAt: number;
  going?: readonly string[];
  joinable?: boolean;
  title?: string;
  poster?: string;
  host?: string;
}

type EveningJoin = (id: string) => Promise<boolean> | boolean;

let eveningSource: () => readonly Evening[] = () => [];
let eveningJoin: EveningJoin | null = null;

export function setEveningSource(fn: () => readonly Evening[]): void {
  eveningSource = fn;
}

export function setEveningJoin(fn: EveningJoin | null): void {
  eveningJoin = fn;
}

export const hasEveningJoin = (): boolean => eveningJoin !== null;

export const joinEvening = (id: string): Promise<boolean> => Promise.resolve(eveningJoin ? eveningJoin(id) : false);

export const upcomingEvenings = (now: number = Date.now()): Evening[] =>
  eveningSource().filter((e) => e.startsAt >= now).sort((a, b) => a.startsAt - b.startsAt);

export function eveningFor(type: MediaKind, tmdbId: number, now: number = Date.now()): Evening | null {
  const next = eveningSource()
    .filter((e) => e.type === type && e.tmdbId === tmdbId && e.startsAt >= now)
    .sort((a, b) => a.startsAt - b.startsAt)[0];
  return next ?? null;
}

export function circleOf(s: Pick<SocialState, 'friends' | 'household'>): FriendV3[] {
  const seen = new Set<string>();
  return [...(s.household || []), ...(s.friends || [])].filter((f) => !seen.has(f.pid) && !!seen.add(f.pid));
}

export const friendName = (f: Pick<FriendV3, 'nickname' | 'handle'>): string => f.nickname || f.handle.name;

export function wantersOf(s: SocialState, type: MediaKind, tmdbId: number, now: number = Date.now()): FriendV3[] {
  const friends = new Map(circleOf(s).filter((f) => !f.muted).map((f) => [f.pid, f]));
  const pids = new Set<string>();
  for (const a of s.activity) {
    if (WANT_KINDS.includes(a.kind) && a.media.type === type && a.media.tmdbId === tmdbId && now - a.at <= WANT_WINDOW_MS) pids.add(a.pid);
  }
  for (const d of Object.values(s.listDetails)) {
    for (const it of d.items) if (it.type === type && it.tmdbId === tmdbId) pids.add(it.addedBy);
  }
  eveningFor(type, tmdbId, now)?.going?.forEach((pid) => pids.add(pid));
  return [...pids]
    .map((pid) => friends.get(pid))
    .filter((f): f is FriendV3 => !!f)
    .sort((a, b) => friendName(a).localeCompare(friendName(b), 'fr'));
}

export function wantNames(names: readonly string[]): { shown: string[]; more: number } {
  return names.length > 3 ? { shown: names.slice(0, 3), more: names.length - 3 } : { shown: [...names], more: 0 };
}

export const wantVerb = (count: number): string => (count > 1 ? t('veulent le voir') : t('veut le voir'));

export function eveningTime(ts: number): string {
  const d = new Date(ts);
  const m = d.getMinutes();
  return `${d.getHours()} h${m ? ' ' + String(m).padStart(2, '0') : ''}`;
}

const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const dayStart = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

export function eveningDay(ts: number, now: number = Date.now()): string {
  const d = new Date(ts);
  const days = Math.round((dayStart(d) - dayStart(new Date(now))) / 86_400_000);
  if (days <= 0) return t('Ce soir');
  if (days === 1) return t('Demain');
  if (days < 7) return WEEKDAYS[d.getDay()] ?? '';
  return d.getDate() + '/' + String(d.getMonth() + 1).padStart(2, '0');
}

export interface MineProgress {
  kind: MediaKind;
  season?: number | null;
  episode?: number | null;
  position: number;
  duration?: number;
  finished?: boolean;
  suggested?: boolean;
}

export interface FriendAhead {
  friend: HomeTitleProgress['friend'];
  marker: number | null;
  text: string;
}

const fraction = (pos: number, duration: number | undefined, finished: boolean | undefined): number =>
  finished ? 1 : duration && duration > 0 ? Math.max(0, Math.min(1, pos / duration)) : 0;

export function friendAhead(mine: MineProgress, items: readonly HomeTitleProgress[], muted: ReadonlySet<string> = new Set()): FriendAhead | null {
  const list = items.filter((i) => i.type === mine.kind && !muted.has(i.friend.pid));
  if (!list.length) return null;
  const mSeason = mine.season ?? 0;
  const mEp = mine.episode ?? 1;
  const here = (ep: number, pos: number, duration: number | undefined, finished: boolean | undefined): [number, number] =>
    finished ? [ep + 1, 0] : [ep, fraction(pos, duration, false)];
  const [mEpisode] = mine.suggested ? [mEp] : here(mEp, mine.position, mine.duration, mine.finished);
  const rank = (i: HomeTitleProgress): [number, number, number] => {
    if (mine.kind !== 'series') return [0, 0, fraction(i.pos, i.duration, i.finished)];
    const [ep, frac] = here(i.episode ?? mEp, i.pos, i.duration, i.finished);
    return [i.season ?? mSeason, ep, frac];
  };
  const best = list.reduce((a, b) => {
    const [as, ae, af] = rank(a);
    const [bs, be, bf] = rank(b);
    return bs !== as ? (bs > as ? b : a) : be !== ae ? (be > ae ? b : a) : bf > af ? b : a;
  });
  const [fSeason, fEpisode, fFrac] = rank(best);
  if (mine.kind !== 'series') return { friend: best.friend, marker: Math.round(fFrac * 100), text: '' };
  const name = friendName(best.friend);
  if (fSeason < mSeason) return { friend: best.friend, marker: null, text: '' };
  if (fSeason > mSeason) return { friend: best.friend, marker: 100, text: `${name} ${t('est à S{fSeason} · É', { fSeason })}${fEpisode}` };
  const gap = fEpisode - mEpisode;
  const marker = gap === 0 ? Math.round(fFrac * 100) : gap > 0 ? 100 : null;
  return { friend: best.friend, marker, text: gap >= 1 ? `${name} ${t('a {gap} épisode{v} d\'avance', { gap, v: gap > 1 ? 's' : '' })}` : '' };
}

export const NOBODY_ELSE = t('Personne d\'autre ne l\'a commencé');
