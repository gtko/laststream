/* Scène culte lancée dans le lecteur (LAST-1728) : le moment de la réplique vient des sous-titres OpenSubtitles d'une autre
 * copie du film, qui peut être décalée (montage, 25 i/s contre 23,976 i/s : plusieurs minutes en fin de film). Une fois la
 * lecture partie, on cherche la réplique dans les sous-titres de la copie lue (piste du fichier d'abord : calée par
 * construction) et on recale le début et la fin de la scène. Moment introuvable en ligne (aucun sous-titre OpenSubtitles ne
 * contient la réplique) : `at` vaut null, le film part du début et la réplique est cherchée dans toute la copie lue.
 * Logique pure ici, testée ; le branchement est dans sessionTick. */
import type { DialogSource } from './dialogFind';
import { findInSources } from './dialogFind';

/** Score de la recherche floue à partir duquel la réplique est considérée retrouvée (le même que le serveur). */
const REFINE_SCORE = 0.62;
/** Écart maximal cru entre le moment estimé et celui de la copie lue (dérive de cadence sur un film de 3 h : ≈ 7 min). */
export const REFINE_MAX_SHIFT = 9 * 60;
/** En dessous de cet écart, on ne touche à rien (pas de saut pour une seconde). */
const REFINE_MIN_SHIFT = 3;

/** Ce que le lecteur sait de la scène lancée depuis #/scenes (options de lancement). */
export interface SceneLaunch {
  lines: string[];
  /** Moment estimé sur une autre copie, ou null : à chercher dans toute la copie lue. */
  at: number | null;
  before: number;
  after: number;
  /** « Film depuis la scène » : une fois la réplique retrouvée, le film continue (pas d'arrêt en fin de scène). */
  open?: boolean;
}

/** Arrêt provisoire passé au lecteur pendant la recherche dans la copie (moment encore inconnu) : jamais atteint. */
export const SCENE_SEARCH_STOP = 24 * 3600;

/** Scène culte dans les options de lancement, ou null (lecture ordinaire). */
export function sceneLaunchOf(opts: Record<string, unknown> | undefined | null): SceneLaunch | null {
  const s = opts && typeof opts.scene === 'object' && opts.scene ? (opts.scene as Partial<SceneLaunch>) : null;
  if (!s || !Array.isArray(s.lines) || (typeof s.at !== 'number' && s.at !== null) || typeof s.before !== 'number' || typeof s.after !== 'number') return null;
  const lines = s.lines.filter((l): l is string => typeof l === 'string' && l.trim() !== '');
  if (!lines.length) return null;
  return { lines, at: s.at, before: s.before, after: s.after, ...(s.open === true ? { open: true } : {}) };
}

/**
 * Moment de la réplique dans la copie lue : parmi les répliques retrouvées (une des `lines`, score suffisant), la plus proche
 * du moment estimé, à moins de REFINE_MAX_SHIFT. Sans moment estimé : la mieux notée dans tout le film (à égalité, la
 * première). Null si rien de sûr : la scène reste où elle est.
 */
export function refinedAt(sources: readonly DialogSource[], scene: SceneLaunch): number | null {
  const at = scene.at;
  let best: { time: number; score: number } | null = null;
  for (const line of scene.lines) {
    for (const r of findInSources(sources, line, 5)) {
      if (r.score < REFINE_SCORE) continue;
      if (at === null) {
        if (!best || r.score > best.score || (r.score === best.score && r.time < best.time)) best = r;
        continue;
      }
      if (Math.abs(r.time - at) > REFINE_MAX_SHIFT) continue;
      if (!best || Math.abs(r.time - at) < Math.abs(best.time - at)) best = r;
    }
  }
  return best ? best.time : null;
}

/** Nouvelle fenêtre de la scène si le moment retrouvé s'écarte assez de l'estimé ; null sinon. */
export function refinedWindow(scene: SceneLaunch, at: number | null): { start: number; stop: number; at: number } | null {
  if (at === null || (scene.at !== null && Math.abs(at - scene.at) < REFINE_MIN_SHIFT)) return null;
  return { start: Math.max(0, Math.round(at - scene.before)), stop: Math.round(at + scene.after), at };
}
