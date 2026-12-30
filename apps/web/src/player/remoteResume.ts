import type { OwnProgress } from '../data/ownSync';
import { REMOTE_PROGRESS_EVENT } from '../data/progressSync';
import { t as tr } from '../i18n';
import { formatClock } from './progress';
import { seekTo } from './sessionActions';
import { S } from './sessionState';
import { saveProgress } from './sessionTick';
import type { PlayerUI } from './sessionTypes';

const REMOTE_JUMP_MIN_GAP = 15;
export const PAUSED_SAVE_DELAY_MS = 1_200;

export interface LocalPlayback {
  key: string;
  season?: number;
  episode?: number;
  paused: boolean;
  time: number;
}

export function remoteJumpTarget(cur: LocalPlayback, item: OwnProgress): number | null {
  const key = (item.type === 'series' ? 'tv:' : 'movie:') + item.tmdbId;
  if (cur.key !== key || !cur.paused || item.finished || item.positionSec < 5) return null;
  if ((item.season ?? undefined) !== cur.season || (item.episode ?? undefined) !== cur.episode) return null;
  return Math.abs(item.positionSec - cur.time) < REMOTE_JUMP_MIN_GAP ? null : item.positionSec;
}

export const movedSinceSave = (lastPos: number | undefined, time: number): boolean => lastPos === undefined || Math.abs(time - lastPos) >= 1;

export function savePausedPosition(): void {
  const p = S.P;
  if (!p || !p.engine || !p.engine.state().paused) return;
  if (movedSinceSave(p.lastSavePos, p.engine.state().time)) saveProgress(true);
}

let pausedTimer: ReturnType<typeof setTimeout> | undefined;
export function schedulePausedSave(): void {
  clearTimeout(pausedTimer);
  pausedTimer = setTimeout(savePausedPosition, PAUSED_SAVE_DELAY_MS);
}

export function onRemoteProgress(item: OwnProgress): void {
  const p = S.P;
  if (!p || !p.engine || !p.view || p.addon) return;
  const st = p.engine.state();
  const cur: LocalPlayback = { key: p.req.key, season: p.cur.season ?? undefined, episode: p.cur.episode ?? undefined, paused: !!st.paused, time: st.time };
  const target = remoteJumpTarget(cur, item);
  if (target === null) return;
  (S.ui as PlayerUI).toast(tr('Mis en pause à {heure} sur un autre appareil', { heure: formatClock(target) }), 10_000, {
    label: tr('Reprendre là'),
    run: () => seekTo(target),
  });
}

export function watchRemoteResume(): void {
  window.addEventListener(REMOTE_PROGRESS_EVENT, (e) => onRemoteProgress((e as CustomEvent<OwnProgress>).detail));
}
