import type { FriendView, Watching } from './socialV2Api';
import { t } from '../i18n';

export interface PlayRequest {
  type: 'movie' | 'tv';
  id: string;
  name: string;
  season: number | null;
  episode: number | null;
  key: string;
  imdb?: string;
}

export type WatchPoint = Pick<Watching, 'pos' | 'duration' | 'paused' | 'at'>;

interface PlayOpts {
  resume: 'none';
  startAt: number | WatchPoint;
  stopAt?: number;
}

type Launch = (request: PlayRequest, opener: Element | null, opts: PlayOpts) => unknown;

export interface MediaRef {
  type: 'movie' | 'series';
  tmdbId: number;
  title?: string;
  imdbId?: string;
  season?: number;
  episode?: number;
}

export interface PlaybackDeps {
  launch: Launch;
  toast: (msg: string) => void;
}

export const LAUNCH_ERROR = t('Impossible de lancer la lecture.');
export const NOT_OPENABLE = t('Ce passage ne peut pas être ouvert : numéro d’épisode inconnu.');

export function resumePosition(w: Pick<Watching, 'pos' | 'duration' | 'paused' | 'at'>, nowMs: number): number {
  const base = typeof w.pos === 'number' && Number.isFinite(w.pos) ? w.pos : 0;
  const at = w.at;
  const elapsed = !w.paused && typeof at === 'number' && Number.isFinite(at) && Number.isFinite(nowMs) ? Math.max(0, nowMs - at) / 1000 : 0;
  let pos = Math.max(0, base + elapsed);
  const duration = w.duration;
  if (duration !== undefined && Number.isFinite(duration) && duration > 0) pos = Math.min(pos, Math.max(0, duration - 5));
  return pos;
}

export function playRequestOf(m: MediaRef): PlayRequest | null {
  if (!Number.isInteger(m.tmdbId) || m.tmdbId <= 0) return null;
  const id = String(m.tmdbId);
  if (m.type === 'movie') {
    const movie: PlayRequest = { type: 'movie', id, name: m.title ?? '', season: null, episode: null, key: 'movie:' + id };
    return m.imdbId ? { ...movie, imdb: m.imdbId } : movie;
  }
  const { season, episode } = m;
  if (season === undefined || !Number.isInteger(season) || season < 0) return null;
  if (episode === undefined || !Number.isInteger(episode) || episode < 1) return null;
  const series: PlayRequest = { type: 'tv', id, name: m.title ?? '', season, episode, key: 'tv:' + id };
  return m.imdbId ? { ...series, imdb: m.imdbId } : series;
}

export function playAt(deps: PlaybackDeps, media: MediaRef, startAt: number | WatchPoint, opener: Element | null = null, stopAt?: number): boolean {
  const request = playRequestOf(media);
  if (!request) {
    deps.toast(NOT_OPENABLE);
    return false;
  }
  const start = typeof startAt === 'number' ? (Number.isFinite(startAt) && startAt > 0 ? startAt : 0) : startAt;
  try {
    const opts: PlayOpts = { resume: 'none', startAt: start };
    if (typeof start === 'number' && typeof stopAt === 'number' && Number.isFinite(stopAt) && stopAt > start) opts.stopAt = stopAt;
    const started = deps.launch(request, opener, opts);
    Promise.resolve(started).catch(() => deps.toast(LAUNCH_ERROR));
  } catch {
    deps.toast(LAUNCH_ERROR);
    return false;
  }
  return true;
}

export function createWatchWithHandler(deps: PlaybackDeps): (friend: FriendView | null) => void {
  return (friend) => {
    const name = friend?.handle?.name || t('Cet ami');
    const w = friend?.watching;
    if (!w) {
      deps.toast(t('{name} ne regarde rien pour le moment.', { name }));
      return;
    }
    const point: WatchPoint = { pos: w.pos, at: w.at, paused: w.paused, duration: w.duration };
    playAt(deps, { type: w.type, tmdbId: w.tmdbId, title: w.title, imdbId: w.imdbId, season: w.season, episode: w.episode }, point, null);
  };
}

const CLIP_SKIP_SEC = 5;

export type ClipStep = { action: 'wait' | 'stop' | 'cancel'; armed: boolean };

export function clipStep(g: { from: number; stopAt: number; armed: boolean }, time: number): ClipStep {
  if (!Number.isFinite(time)) return { action: 'wait', armed: g.armed };
  if (time < g.from - 2) return { action: g.armed ? 'cancel' : 'wait', armed: g.armed };
  if (time >= g.stopAt + CLIP_SKIP_SEC) return { action: 'cancel', armed: true };
  return { action: time >= g.stopAt ? 'stop' : 'wait', armed: true };
}
