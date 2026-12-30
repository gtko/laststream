import { CINEMA_ELEMENTS, DEFAULT_CINEMA_HIDDEN, cinemaOn, type CinemaElement, type CinemaState, type CinemaUntil, type SocialState } from '../data/socialStore';
import type { Message } from '../data/socialV2Api';
import type { PlaybackSocial } from '../data/socialV3Api';
import { t } from '../i18n';

export const CINEMA_MENU_DEFAULT: CinemaElement[] = [...DEFAULT_CINEMA_HIDDEN, 'friendsPresence'];

export const CINEMA_LABELS: Record<CinemaElement, string> = {
  bubbles: t('Bulles de messages'),
  notes: t('Notes et emojis'),
  markers: t('Marqueurs sur la barre'),
  friendsPresence: t('« Un ami regarde aussi »'),
  myPresence: t('Ma présence (invisible)'),
  partyRequests: t('Demandes de watch party'),
};

export type CinemaDuration = 'film' | 'hour' | 'always';
export const HOUR_MS = 3_600_000;

export function untilFor(d: CinemaDuration, now: number): CinemaUntil {
  return d === 'hour' ? now + HOUR_MS : d;
}

export function durationOf(until: CinemaUntil | null): CinemaDuration {
  return until === 'always' ? 'always' : typeof until === 'number' ? 'hour' : 'film';
}

export function startPolicy(p: PlaybackSocial | undefined): { cinema: boolean; quiet: CinemaElement[] } {
  if (p === 'cinema') return { cinema: true, quiet: [] };
  if (p === 'messages') return { cinema: false, quiet: ['notes', 'markers', 'friendsPresence'] };
  return { cinema: false, quiet: [] };
}

export function hiddenElements(c: CinemaState, now: number, quiet: readonly CinemaElement[] = []): Set<CinemaElement> {
  const out = new Set<CinemaElement>(quiet);
  if (cinemaOn(c, now)) for (const e of c.hidden) out.add(e);
  return out;
}

export const menuElements = (): readonly CinemaElement[] => CINEMA_ELEMENTS;

export function menuSelection(hidden: readonly CinemaElement[]): CinemaElement[] {
  const same = hidden.length === DEFAULT_CINEMA_HIDDEN.length && DEFAULT_CINEMA_HIDDEN.every((e) => hidden.includes(e));
  return same ? [...CINEMA_MENU_DEFAULT] : [...hidden];
}

export function toggleElement(list: readonly CinemaElement[], el: CinemaElement): CinemaElement[] {
  return list.includes(el) ? list.filter((x) => x !== el) : [...list, el];
}

export function cinemaEndsOnTeardown(silent: boolean, active: boolean): boolean {
  return !silent && active;
}

export function filmEnded(until: CinemaUntil | null, st: { time: number; duration: number; ended?: boolean }): boolean {
  if (until !== 'film') return false;
  if (st.ended) return true;
  return Number.isFinite(st.duration) && st.duration > 30 && st.time >= st.duration - 1;
}

export function remainingLabel(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const m = Math.round(seconds / 60);
  const h = Math.floor(m / 60);
  const mm = m % 60;
  if (h > 0) return `${h} ${t('h {v} restantes', { v: String(mm).padStart(2, '0') })}`;
  return `${Math.max(1, m)} ${t('min restantes')}`;
}

export function indicatorText(count: number): string {
  if (count <= 0) return t('Mode cinéma');
  return `${t('Mode cinéma · {count} message{v} en attente', { count, v: count > 1 ? 's' : '' })}`;
}

export const STACK_MAX = 3;
export interface BubbleQueue { current: Message | null; next: Message[] }
export const emptyQueue = (): BubbleQueue => ({ current: null, next: [] });

export function pushBubble(q: BubbleQueue, m: Message, locked: boolean): BubbleQueue {
  if (q.current?.id === m.id || q.next.some((x) => x.id === m.id)) return q;
  if (!q.current && !locked) return { current: m, next: q.next };
  return { current: q.current, next: [...q.next, m].slice(-STACK_MAX) };
}

export function advanceBubble(q: BubbleQueue): BubbleQueue {
  const [head, ...rest] = q.next;
  return { current: head ?? null, next: rest };
}

type HeatLevel = 0 | 1 | 2 | 3;
export interface HeatBar { h: number; level: HeatLevel }

export function heatBars(buckets: readonly number[]): HeatBar[] {
  const clean = buckets.map((b) => (Number.isFinite(b) && b > 0 ? b : 0));
  const max = Math.max(0, ...clean);
  if (max <= 0) return [];
  return clean.map((v) => {
    const r = v / max;
    return { h: r, level: r >= 0.8 ? 3 : r >= 0.5 ? 2 : r >= 0.25 ? 1 : 0 };
  });
}

export function bucketAt(time: number, duration: number, n: number): number {
  if (!(duration > 0) || n <= 0 || !Number.isFinite(time)) return -1;
  return Math.min(n - 1, Math.max(0, Math.floor((time / duration) * n)));
}

export function isFuture(notePos: number, time: number, antiSpoiler: boolean): boolean {
  return antiSpoiler && Number.isFinite(notePos) && Number.isFinite(time) && notePos > time + 1;
}

export interface WatchMedia { type: 'movie' | 'series'; tmdbId: number; season?: number; episode?: number }
export interface WatchPeer { pid: string; name: string; color: string; pos: number }
const WATCH_FRESH_MS = 90_000;

export function roomNames(username: unknown): string[] {
  const name = String(username ?? '').trim().toLowerCase();
  const dot = name.lastIndexOf(' · ');
  return dot === -1 ? [name] : [name, name.slice(dot + 3).trim()];
}

export function isInRoom(f: { handle: { name: string; full: string }; nickname?: string | null }, participants: readonly { username: string }[] | null | undefined): boolean {
  if (!participants || participants.length === 0) return false;
  const wanted = [f.handle.name, f.handle.full, f.nickname].map((n) => String(n ?? '').trim().toLowerCase()).filter(Boolean);
  return participants.some((q) => roomNames(q.username).some((n) => n !== '' && wanted.includes(n)));
}

export function friendsWatching(s: Pick<SocialState, 'friends' | 'household'>, media: WatchMedia | null, now: number, duration = 0, room: readonly { username: string }[] | null = null): WatchPeer[] {
  if (!media) return [];
  const seen = new Set<string>();
  const out: WatchPeer[] = [];
  for (const f of [...s.friends, ...s.household]) {
    const w = f.watching;
    if (!w || seen.has(f.pid) || f.status === 'offline') continue;
    if (room && isInRoom(f, room)) continue;
    if (w.type !== media.type || w.tmdbId !== media.tmdbId) continue;
    if (media.type === 'series' && (w.season !== media.season || w.episode !== media.episode)) continue;
    if (typeof w.pos !== 'number' || !Number.isFinite(w.pos) || typeof w.at !== 'number') continue;
    const age = now - w.at;
    if (age > WATCH_FRESH_MS) continue;
    let pos = w.pos + (w.paused ? 0 : Math.max(0, age) / 1000);
    const dur = w.duration ?? duration;
    if (dur > 0) pos = Math.min(pos, dur);
    seen.add(f.pid);
    out.push({ pid: f.pid, name: f.nickname || f.handle.name, color: f.avatarColor, pos: Math.max(0, pos) });
  }
  return out;
}

export function isTouchLayout(): boolean {
  try {
    const mm = globalThis.matchMedia;
    if (typeof mm !== 'function') return false;
    return mm('(pointer: coarse)').matches || mm('(max-width: 767px)').matches;
  } catch { return false; }
}

export const initialOf = (name: string): string => (Array.from(name || '?')[0] || '?').toUpperCase();
