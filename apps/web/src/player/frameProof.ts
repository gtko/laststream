/* Repli de la première image mpv (LAST-1686) : une coque qui annonce la première image mais ne l'a pas fait. On ne rend la
 * page transparente que si la lecture avance vraiment (preuve que mpv dessine) : sinon le bureau apparaissait derrière la
 * fenêtre de l'application pendant un long chargement (flux lent, chaîne TV qui ne répond pas). */

/** Délai (ms) avant le premier contrôle, puis intervalle (ms) des contrôles suivants. */
export const FRAME_FALLBACK_MS = 10000;
const RETRY_MS = 1000;
/** Avancée de lecture (s) qui prouve que mpv affiche des images. */
export const FRAME_PROOF_S = 1;

/** Vrai si la lecture a avancé d'au moins FRAME_PROOF_S depuis `from`, hors attente du tampon. */
export const playbackMoved = (from: number, pos: number, stalled: boolean): boolean => pos - from >= FRAME_PROOF_S && !stalled;

/**
 * Surveille la preuve d'image : `onProof` dès que `moved()` est vrai (contrôlé après FRAME_FALLBACK_MS puis chaque seconde),
 * jamais si `done()` devient vrai entre-temps. Renvoie la fonction d'annulation.
 */
export function watchFrameProof(moved: () => boolean, done: () => boolean, onProof: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const arm = (ms: number) => {
    timer = setTimeout(() => {
      timer = null;
      if (done()) return;
      if (moved()) onProof(); else arm(RETRY_MS);
    }, ms);
  };
  arm(FRAME_FALLBACK_MS);
  return () => { if (timer) clearTimeout(timer); timer = null; };
}
