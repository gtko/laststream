import { t } from '../i18n';
import { isOfflineView } from './offlinePlay';
import type { SourceView } from '../sources/info';

export const SCENE_SEARCH_STOP = 24 * 3600;

export const MIN_MOVIE_SEC = 15 * 60;
export const MIN_EPISODE_SEC = 90;
const NEED_SLACK_SEC = 5;

export interface DurationCase {
  duration: number;
  type: 'movie' | 'tv';
  needAt?: number | null;
}

export function implausibleDuration(c: DurationCase): boolean {
  if (!Number.isFinite(c.duration) || c.duration <= 0) return false;
  if (c.duration < (c.type === 'movie' ? MIN_MOVIE_SEC : MIN_EPISODE_SEC)) return true;
  return typeof c.needAt === 'number' && Number.isFinite(c.needAt) && c.needAt > c.duration + NEED_SLACK_SEC;
}

export const DURATION_SETTLE_SEC = 4;

function settledShort(p: DurationSession, url: string, st: DurationState): boolean {
  const time = typeof st.time === 'number' && Number.isFinite(st.time) ? st.time : 0;
  const probe = p.durationProbe;
  if (st.ended) return true;
  if (!probe || probe.url !== url || Math.abs(probe.duration - st.duration) > 0.5) {
    p.durationProbe = { url, duration: st.duration, time };
    return false;
  }
  return time - probe.time >= DURATION_SETTLE_SEC;
}

export interface DurationSession {
  mediaUrl?: string | null;
  durationFor?: string | null;
  durationProbe?: { url: string; duration: number; time: number } | null;
  failing?: boolean;
  reloading?: boolean;
  stopAt?: number;
  req: { type: string };
  view?: SourceView | null;
}

export interface DurationState { duration: number; time?: number; ended?: boolean }

export function durationTick(p: DurationSession, st: DurationState, fail: (reason: string) => void, offline = isOfflineView(p.view)): void {
  if (p.durationFor === p.mediaUrl || !(st.duration > 0) || p.failing || p.reloading || offline) return;
  const url = p.mediaUrl ?? '';
  const needAt = typeof p.stopAt === 'number' && p.stopAt < SCENE_SEARCH_STOP ? p.stopAt : null;
  if (!implausibleDuration({ duration: st.duration, type: p.req.type === 'tv' ? 'tv' : 'movie', needAt })) {
    p.durationFor = p.mediaUrl;
    p.durationProbe = null;
    return;
  }
  if (!settledShort(p, url, st)) return;
  p.durationFor = p.mediaUrl;
  p.durationProbe = null;
  fail(t('Durée de la vidéo incohérente : ce n’est pas le film'));
}
