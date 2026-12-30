import { deletePresence, putPresence, type Status, type Watching } from './socialV2Api';
import { getState, subscribe } from './socialStore';

export const HEARTBEAT_MS = 25_000;
export const CHECK_MS = 5_000;
export const DEBOUNCE_MS = 1_000;
const JUMP_S = 2;

export interface MediaInfo {
  type: 'movie' | 'series'; tmdbId: number; imdbId?: string; title: string;
  season?: number; episode?: number; poster?: string;
}
export interface Playback { time: number; duration?: number; paused: boolean; rate?: number }
export interface Tick { time: number; at: number; paused: boolean }
export interface Mark { key: string; paused: boolean; at: number }
export type Reason = 'media' | 'state' | 'heartbeat';
export interface Sender {
  put(w: Watching | null): Promise<unknown>;
  del(): Promise<unknown>;
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

export function mediaKey(m: MediaInfo | null): string {
  return m ? [m.type, m.tmdbId, m.season ?? '', m.episode ?? ''].join(':') : '';
}

export function buildWatching(m: MediaInfo, pb: Playback, now: number): Watching {
  const w: Watching = {
    type: m.type, tmdbId: m.tmdbId, title: m.title,
    pos: finite(pb.time) && pb.time > 0 ? Math.round(pb.time * 10) / 10 : 0,
    paused: pb.paused, at: now,
  };
  if (m.imdbId) w.imdbId = m.imdbId;
  if (m.poster) w.poster = m.poster;
  if (m.type === 'series') {
    if (m.season != null) w.season = m.season;
    if (m.episode != null) w.episode = m.episode;
  }
  if (finite(pb.duration) && pb.duration > 0) w.duration = Math.round(pb.duration * 10) / 10;
  return w;
}

export function isJump(prev: Tick, time: number, now: number, rate: number): boolean {
  const moved = prev.paused ? 0 : ((now - prev.at) / 1000) * rate;
  return Math.abs(time - (prev.time + moved)) > JUMP_S;
}

export function reasonFor(last: Mark | null, cur: { key: string; paused: boolean; pending: boolean; now: number }): Reason | null {
  if (!last || last.key !== cur.key) return 'media';
  if ((cur.paused !== last.paused || cur.pending) && cur.now - last.at >= DEBOUNCE_MS) return 'state';
  if (cur.now - last.at >= HEARTBEAT_MS) return 'heartbeat';
  return null;
}

const defaultSender: Sender = { put: (w) => putPresence(w), del: () => deletePresence() };
let sender: Sender = defaultSender;
const storeStatus = (): Status => getState().status;
let statusOf: () => Status = storeStatus;

export function setPresenceSender(s: Sender | null): void {
  sender = s ?? defaultSender;
}

export function setPresenceStatusSource(fn: (() => Status) | null): void {
  statusOf = fn ?? storeStatus;
}

let active = false;
let kid = false;
let timer: ReturnType<typeof setInterval> | undefined;
let media: MediaInfo | null = null;
let playback: Playback | null = null;
let tick: Tick | null = null;
let last: Mark | null = null;
let pending = false;
let unsubStatus: (() => void) | null = null;
let wasInvisible = false;

function fire(call: () => Promise<unknown>): void {
  try {
    Promise.resolve(call()).catch(() => undefined);
  } catch {}
}

function flush(now: number): void {
  if (!active || kid) return;
  if (media && !playback) return;
  if (statusOf() === 'invisible') return;
  const key = mediaKey(media);
  const paused = media && playback ? playback.paused : false;
  const reason = reasonFor(last, { key, paused, pending, now });
  if (!reason) return;
  last = { key, paused, at: now };
  pending = false;
  const body = media && playback ? buildWatching(media, playback, now) : null;
  fire(() => sender.put(body));
}

function onHide(): void {
  if (active && !kid && statusOf() !== 'invisible') fire(() => sender.del());
}

function onStatusChange(): void {
  const invisible = statusOf() === 'invisible';
  if (invisible && !wasInvisible && active && !kid) fire(() => sender.del());
  wasInvisible = invisible;
}

export function startPresenceV2(isKid: boolean): void {
  stopPresenceV2(false);
  active = true;
  kid = isKid;
  if (kid) return;
  flush(Date.now());
  timer = setInterval(() => flush(Date.now()), CHECK_MS);
  wasInvisible = statusOf() === 'invisible';
  unsubStatus = subscribe(onStatusChange);
  if (typeof window !== 'undefined') window.addEventListener('pagehide', onHide);
}

export function stopPresenceV2(offline = true): void {
  const was = active && !kid;
  clearInterval(timer);
  timer = undefined;
  unsubStatus?.();
  unsubStatus = null;
  if (typeof window !== 'undefined') window.removeEventListener('pagehide', onHide);
  if (offline && was && statusOf() !== 'invisible') fire(() => sender.del());
  active = false;
  kid = false;
  media = null;
  playback = null;
  tick = null;
  last = null;
  pending = false;
}

export function setPresenceMedia(m: MediaInfo | null): void {
  media = active && !kid ? m : null;
  playback = null;
  tick = null;
  pending = false;
  if (!media) flush(Date.now());
}

export function presenceTick(p: Playback): void {
  if (!active || kid) return;
  const now = Date.now();
  const time = finite(p.time) ? p.time : 0;
  const rate = finite(p.rate) && p.rate > 0 ? p.rate : 1;
  if (media) {
    if (tick && isJump(tick, time, now, rate)) pending = true;
    tick = { time, at: now, paused: !!p.paused };
    playback = { time, duration: p.duration, paused: !!p.paused, rate };
  }
  flush(now);
}
