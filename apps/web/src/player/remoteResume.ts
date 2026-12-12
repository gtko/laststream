/* Reprise synchronisée, côté lecteur : position envoyée dès qu'elle bouge en pause, et proposition de rejoindre la position
 * d'un autre appareil quand ce lecteur est en pause sur le même épisode (« Mis en pause à 42:10 sur un autre appareil »). */

import type { OwnProgress } from '../data/ownSync';
import { REMOTE_PROGRESS_EVENT } from '../data/progressSync';
import { t as tr } from '../i18n';
import { formatClock } from './progress';
import { seekTo } from './sessionActions';
import { S } from './sessionState';
import { saveProgress } from './sessionTick';
import type { PlayerUI } from './sessionTypes';

/** Écart (secondes) en dessous duquel la position d'un autre appareil est considérée comme la même. */
const REMOTE_JUMP_MIN_GAP = 15;
/** Attente après le dernier mouvement en pause avant d'envoyer la position (le curseur glissé n'envoie qu'une fois). */
export const PAUSED_SAVE_DELAY_MS = 1_200;

/** Lecture de ce lecteur, telle que la décision la voit. */
export interface LocalPlayback {
  key: string;
  season?: number;
  episode?: number;
  paused: boolean;
  time: number;
}

/**
 * Position à proposer quand un autre appareil du profil vient d'écrire `item` : même titre et même épisode, ce lecteur en
 * pause, l'autre position assez loin de la nôtre et pas en fin d'épisode. null sinon (lecture en cours ici : on ne dérange pas).
 */
export function remoteJumpTarget(cur: LocalPlayback, item: OwnProgress): number | null {
  const key = (item.type === 'series' ? 'tv:' : 'movie:') + item.tmdbId;
  if (cur.key !== key || !cur.paused || item.finished || item.positionSec < 5) return null;
  if ((item.season ?? undefined) !== cur.season || (item.episode ?? undefined) !== cur.episode) return null;
  return Math.abs(item.positionSec - cur.time) < REMOTE_JUMP_MIN_GAP ? null : item.positionSec;
}

/** Vrai si la position a bougé d'au moins une seconde depuis le dernier envoi (ou si rien n'a encore été envoyé). */
export const movedSinceSave = (lastPos: number | undefined, time: number): boolean => lastPos === undefined || Math.abs(time - lastPos) >= 1;

/** En pause : envoie la position si elle a bougé (saut pendant la pause, pause venue du moteur ou du système). */
export function savePausedPosition(): void {
  const p = S.P;
  if (!p || !p.engine || !p.engine.state().paused) return;
  if (movedSinceSave(p.lastSavePos, p.engine.state().time)) saveProgress(true);
}

let pausedTimer: ReturnType<typeof setTimeout> | undefined;
/** Mouvement en pause : la position part 1,2 s après le dernier, une seule fois. */
export function schedulePausedSave(): void {
  clearTimeout(pausedTimer);
  pausedTimer = setTimeout(savePausedPosition, PAUSED_SAVE_DELAY_MS);
}

/** Reçoit une reprise d'un autre appareil (événement de progressSync) et propose de s'y placer si la décision le permet. */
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

/** Branche l'écoute (une fois, à la création de l'interface du lecteur). */
export function watchRemoteResume(): void {
  window.addEventListener(REMOTE_PROGRESS_EVENT, (e) => onRemoteProgress((e as CustomEvent<OwnProgress>).detail));
}
