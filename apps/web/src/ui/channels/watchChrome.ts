/* Habillage commun des lecteurs YouTube et Twitch (espace Streaming) : boutons et masquage automatique des barres,
 * repris du lecteur des films (classes lp-* de styles/player.css). */
import { esc } from '../util.js';

export interface BtnOpts {
  /** Attributs ajoutés tels quels (déjà échappés). */
  extra?: string;
  cls?: string;
}

/** Bouton rond du lecteur : `act` dans data-yt, libellé en aria-label et en bulle. */
export function lpBtn(act: string, icon: string, label: string, opts: BtnOpts = {}): string {
  return '<button type="button" class="lp-btn' + (opts.cls ? ' ' + opts.cls : '') + '" data-yt="' + act + '" aria-label="' + esc(label) + '" data-tip="' + esc(label) + '"' +
    (opts.extra ?? '') + '>' + icon + '</button>';
}

/** 75 → « 1:15 », 3725 → « 1:02:05 ». */
export function clock(sec: number): string {
  const t = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const ss = String(t % 60).padStart(2, '0');
  return h ? h + ':' + String(m).padStart(2, '0') + ':' + ss : m + ':' + ss;
}

export const CC_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 10.5a2 2 0 1 0 0 3M16 10.5a2 2 0 1 0 0 3"/></svg>';

export interface IdleBars {
  wake: () => void;
  stop: () => void;
}

/** Délai avant de masquer les barres sans activité (ms). */
export const IDLE_MS = 3200;

/**
 * Barres visibles (classe is-ui) au mouvement, au toucher et au focus, masquées après IDLE_MS sauf en pause (`paused`)
 * ou quand le focus est dans la barre du bas.
 */
export function idleBars(root: HTMLElement, paused: () => boolean): IdleBars {
  let timer = 0;
  const hide = (): void => {
    const active = document.activeElement;
    const inBar = !!active && root.contains(active) && !!active.closest('.lp-bottom');
    if (!paused() && !inBar) root.classList.remove('is-ui');
  };
  const wake = (): void => {
    root.classList.add('is-ui');
    window.clearTimeout(timer);
    timer = window.setTimeout(hide, IDLE_MS);
  };
  const events = ['pointermove', 'pointerdown', 'focusin'] as const;
  events.forEach((ev) => root.addEventListener(ev, wake));
  wake();
  return {
    wake,
    stop: () => {
      window.clearTimeout(timer);
      events.forEach((ev) => root.removeEventListener(ev, wake));
    },
  };
}
