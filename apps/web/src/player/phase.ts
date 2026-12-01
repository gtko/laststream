/* États du lecteur : CHARGEMENT (recherche, choix, préparation, première image) puis PRÊT. Logique pure, testée. */

export type Phase = 'loading' | 'ready';

/** `open` : nouvelle lecture (ou nouvelle source) ; `media` : le moteur peut montrer une image. */
export type PhaseEvent = 'open' | 'media';

export function nextPhase(cur: Phase, ev: PhaseEvent): Phase {
  if (ev === 'open') return 'loading';
  return cur === 'loading' ? 'ready' : cur;
}

export interface MediaSnapshot {
  duration: number;
  buffering: boolean;
  paused?: boolean;
  /** Moteur de la coque (mpv) : première image pas encore affichée ; le chargeur (fanart) reste devant le bureau. */
  waitingFrame?: boolean;
}

/** Première image prête : durée connue et plus de tampon à remplir (lecture lancée, ou en pause si le navigateur attend un geste). */
export function shouldBeReady(st: MediaSnapshot): boolean {
  return st.duration > 0 && !st.buffering && !st.waitingFrame;
}

export interface LoadingGate {
  phase: Phase;
  /** Une source est en préparation (lien, course, chargement du moteur) : le moteur garde l'état de la source d'avant. */
  reloading: boolean;
  /** Question de reprise affichée, panneau ouvert ou repli en cours : la carte reste. */
  resumePrompt: boolean;
  panelOpen: boolean;
  failing: boolean;
}

/**
 * La carte de chargement s'efface (passage à « prêt »). Jamais pendant la préparation d'une nouvelle source : mpv, libVLC et le
 * lecteur natif gardent la position et la durée de la source d'avant, qui passeraient pour la première image de la nouvelle. Le
 * lecteur passait alors à « prêt » trop tôt, et la carte « Préparation du lien… » affichée juste après ne s'effaçait plus (LAST-1669).
 */
export function canLeaveLoading(g: LoadingGate, st: MediaSnapshot): boolean {
  return g.phase === 'loading' && !g.reloading && !g.resumePrompt && !g.panelOpen && !g.failing && shouldBeReady(st);
}

export interface Chrome {
  /** Barre de position, boutons de transport, icônes de la barre haute. */
  controls: boolean;
  /** Gros bouton lecture / pause et boutons ±10 s au centre. */
  centerButtons: boolean;
  /** `card` : carte de chargement ; `small` : petit anneau (tampon en cours de lecture) ; `none`. */
  spinner: 'card' | 'small' | 'none';
}

/** Ce qui est affiché selon l'état : le chargement ne montre que retour, titre et « Sources » ; un tampon ne montre qu'un petit anneau. */
export function chromeFor(phase: Phase, st: MediaSnapshot): Chrome {
  if (phase === 'loading') return { controls: false, centerButtons: false, spinner: 'card' };
  if (st.buffering) return { controls: true, centerButtons: false, spinner: 'small' };
  return { controls: true, centerButtons: true, spinner: 'none' };
}
