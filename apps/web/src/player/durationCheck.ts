/* Durée incohérente : certains débrideurs servent, à la place du fichier, une courte vidéo « Cette version n'est plus prête
 * chez votre débrideur ». Lisible, sans erreur : seule sa durée la trahit. On passe alors à une autre copie. */
import { t } from '../i18n';
import { isOfflineView } from './offlinePlay';
import type { SourceView } from '../sources/info';

/** Arrêt provisoire passé au lecteur pendant la recherche d'une scène dans la copie (moment encore inconnu) : jamais atteint. */
export const SCENE_SEARCH_STOP = 24 * 3600;

/** En dessous, un film n'en est pas un (le plus court du catalogue des scènes fait plus d'une heure). */
export const MIN_MOVIE_SEC = 15 * 60;
/** En dessous, aucun épisode n'en est un. */
export const MIN_EPISODE_SEC = 90;
/** Marge sur le moment voulu (fin de scène, reprise) avant de juger la vidéo trop courte. */
const NEED_SLACK_SEC = 5;

export interface DurationCase {
  /** Durée annoncée par le moteur (secondes) ; inconnue si 0, négative ou non finie. */
  duration: number;
  type: 'movie' | 'tv';
  /** Moment du film qu'on doit pouvoir atteindre (fin de la scène, position de reprise), s'il y en a un. */
  needAt?: number | null;
}

/** La vidéo chargée ne peut pas être le film (ou l'épisode) attendu. Durée inconnue : on ne juge pas. */
export function implausibleDuration(c: DurationCase): boolean {
  if (!Number.isFinite(c.duration) || c.duration <= 0) return false;
  if (c.duration < (c.type === 'movie' ? MIN_MOVIE_SEC : MIN_EPISODE_SEC)) return true;
  return typeof c.needAt === 'number' && Number.isFinite(c.needAt) && c.needAt > c.duration + NEED_SLACK_SEC;
}

/** Lecture à observer avec une durée courte et inchangée avant de conclure : certains moteurs annoncent d'abord une durée
 * provisoire (flux encore en préparation, durée estimée sur le début du fichier) qui grandit ensuite. */
export const DURATION_SETTLE_SEC = 4;

/**
 * Durée suspecte confirmée : la vidéo est finie, ou la même durée est annoncée depuis {@link DURATION_SETTLE_SEC} s de lecture.
 * Sinon, la mesure est notée (ou renouvelée si la durée a changé) et le jugement attend.
 */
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

/** Ce que le contrôle lit de la session de lecture. */
export interface DurationSession {
  mediaUrl?: string | null;
  durationFor?: string | null;
  /** Durée suspecte en observation pour ce lien : valeur annoncée et position de lecture quand elle est apparue. */
  durationProbe?: { url: string; duration: number; time: number } | null;
  failing?: boolean;
  reloading?: boolean;
  stopAt?: number;
  req: { type: string };
  view?: SourceView | null;
}

/** Relevé du moteur utile au contrôle. */
export interface DurationState { duration: number; time?: number; ended?: boolean }

/**
 * Une fois par lien, durée connue : une vidéo trop courte pour être le film (ou qui s'arrête avant la fin de la scène voulue)
 * est une page d'erreur filmée du débrideur ; `fail` bascule sur une autre copie. Une durée suspecte n'est retenue que si elle
 * reste la même pendant {@link DURATION_SETTLE_SEC} s de lecture (ou si la vidéo se termine) : une durée provisoire qui grandit
 * n'arrête jamais un vrai épisode. Fichiers hors ligne et films de la démo (`offline`) : jamais jugés.
 */
export function durationTick(p: DurationSession, st: DurationState, fail: (reason: string) => void, offline = isOfflineView(p.view)): void {
  if (p.durationFor === p.mediaUrl || !(st.duration > 0) || p.failing || p.reloading || offline) return;
  const url = p.mediaUrl ?? '';
  const needAt = typeof p.stopAt === 'number' && p.stopAt < SCENE_SEARCH_STOP ? p.stopAt : null;
  if (!implausibleDuration({ duration: st.duration, type: p.req.type === 'tv' ? 'tv' : 'movie', needAt })) {
    // Durée plausible : le lien est jugé bon (une durée provisoire courte vue avant ne compte plus).
    p.durationFor = p.mediaUrl;
    p.durationProbe = null;
    return;
  }
  if (!settledShort(p, url, st)) return;
  p.durationFor = p.mediaUrl;
  p.durationProbe = null;
  fail(t('Durée de la vidéo incohérente : ce n’est pas le film'));
}
