/* Scène culte lancée dans le lecteur (LAST-1728) : le moment de la réplique vient des sous-titres OpenSubtitles d'une autre
 * copie du film, qui peut être décalée (montage, 25 i/s contre 23,976 i/s : plusieurs minutes en fin de film). Une fois la
 * lecture partie, on cherche la réplique dans les sous-titres de la copie lue (piste du fichier d'abord : calée par
 * construction) et on recale le début et la fin de la scène. Logique pure ici, testée ; le branchement est dans sessionTick. */
import type { DialogSource } from './dialogFind';
import { findInSources } from './dialogFind';

/** Score de la recherche floue à partir duquel la réplique est considérée retrouvée (le même que le serveur). */
export const REFINE_SCORE = 0.62;
/** Écart maximal cru entre le moment estimé et celui de la copie lue (dérive de cadence sur un film de 3 h : ≈ 7 min). */
export const REFINE_MAX_SHIFT = 9 * 60;
/** En dessous de cet écart, on ne touche à rien (pas de saut pour une seconde). */
export const REFINE_MIN_SHIFT = 3;

/** Ce que le lecteur sait de la scène lancée depuis #/scenes (options de lancement). */
export interface SceneLaunch {
  lines: string[];
  at: number;
  before: number;
  after: number;
}

/** Scène culte dans les options de lancement, ou null (lecture ordinaire). */
export function sceneLaunchOf(opts: Record<string, unknown> | undefined | null): SceneLaunch | null {
  const s = opts && typeof opts.scene === 'object' && opts.scene ? (opts.scene as Partial<SceneLaunch>) : null;
  if (!s || !Array.isArray(s.lines) || typeof s.at !== 'number' || typeof s.before !== 'number' || typeof s.after !== 'number') return null;
  const lines = s.lines.filter((l): l is string => typeof l === 'string' && l.trim() !== '');
  return lines.length ? { lines, at: s.at, before: s.before, after: s.after } : null;
}

/**
 * Moment de la réplique dans la copie lue : parmi les répliques retrouvées (une des `lines`, score suffisant), la plus proche
 * du moment estimé, à moins de REFINE_MAX_SHIFT. Null si rien de sûr : la scène reste où elle est.
 */
export function refinedAt(sources: readonly DialogSource[], scene: SceneLaunch): number | null {
  let best: number | null = null;
  for (const line of scene.lines) {
    for (const r of findInSources(sources, line, 5)) {
      if (r.score < REFINE_SCORE || Math.abs(r.time - scene.at) > REFINE_MAX_SHIFT) continue;
      if (best === null || Math.abs(r.time - scene.at) < Math.abs(best - scene.at)) best = r.time;
    }
  }
  return best;
}

/** Nouvelle fenêtre de la scène si le moment retrouvé s'écarte assez de l'estimé ; null sinon. */
export function refinedWindow(scene: SceneLaunch, at: number | null): { start: number; stop: number; at: number } | null {
  if (at === null || Math.abs(at - scene.at) < REFINE_MIN_SHIFT) return null;
  return { start: Math.max(0, Math.round(at - scene.before)), stop: Math.round(at + scene.after), at };
}
