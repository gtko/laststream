/* Navigation à la télécommande en mode TV (<html data-device="tv">) : une seule règle sur toutes les pages, que les flèches
 * viennent de la télécommande d'une TV Android ou LG, du clavier d'un ordinateur (interface TV forcée pour l'essai) ou du
 * téléphone télécommande (remote/screen.ts rejoue ses touches ici).
 * Avant : hors de la fiche, personne ne prenait les flèches. Sur Android TV, la WebView déplaçait alors le focus elle-même,
 * sur chaque bouton de la page (flèches du bandeau, ••• des rangées…), et ne défilait que du strict nécessaire ; au clavier
 * d'un ordinateur, rien ne bougeait.
 * Maintenant : les vues qui gèrent déjà leurs flèches (fiche, lecteur, panneaux TV, Réglages) passent d'abord ; sinon la
 * navigation spatiale (remote/spatial.ts) choisit l'élément, qui est centré à l'écran avec un défilement doux. */
import { isPlayerFull } from '../player/sessionLoader';
import { rememberInRow, revealCentered, spatialMove, type Dir } from '../remote/spatial';
import { startTvHold } from './tvHold';
import { glideTo } from '../remote/glide';
import { mountTvRail, openTvRail } from './tvRail';

const DIRS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
/** Touche maintenue : un pas toutes les 110 ms au plus, pour que le défilement doux suive au lieu de s'emballer. */
const REPEAT_MS = 110;

const isTv = (): boolean => document.documentElement.dataset.device === 'tv';

/** Champ où les flèches servent au texte ou au choix (gauche / droite dans un champ, toutes dans une liste). */
function keepsArrows(t: EventTarget | null, dir: Dir): boolean {
  if (!(t instanceof Element)) return false;
  if (t.matches('select, textarea, [contenteditable="true"], [role="slider"], input[type="range"]')) return true;
  return t.matches('input') && (dir === 'left' || dir === 'right');
}

let lastMove = 0;

/** Flèche que la page a déjà traitée, ou qu'il faut lui laisser (combinaison, champ, lecteur en plein écran, chaîne en direct). */
function leftToPage(e: KeyboardEvent, dir: Dir): boolean {
  if (!isTv() || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || keepsArrows(e.target, dir)) return true;
  return isPlayerFull() || !(document.getElementById('player')?.hidden ?? true);
}

/** Touche maintenue : vrai si ce pas arrive trop tôt après le précédent. */
function tooSoon(e: KeyboardEvent): boolean {
  const now = performance.now();
  if (e.repeat && now - lastMove < REPEAT_MS) return true;
  lastMove = now;
  return false;
}

/** Vrai si l'élément focalisé est hors de l'écran du côté de `dir` : il est recentré au lieu de bouger. */
function backToFocus(dir: Dir): boolean {
  const a = document.activeElement;
  if (!(a instanceof HTMLElement) || a === document.body || (dir !== 'up' && dir !== 'down')) return false;
  const r = a.getBoundingClientRect();
  if (!r.height || !(dir === 'up' ? r.bottom < 60 : r.top > innerHeight)) return false;
  revealCentered(a);
  return true;
}

/** Flèche non prise par la page : déplacement spatial. Exporté pour les tests. */
export function onTvArrow(e: KeyboardEvent): void {
  const dir = DIRS[e.key];
  if (!dir || leftToPage(e, dir)) return;
  // Jamais le déplacement natif de la WebView, même quand rien ne bouge (bout de rangée) : un seul comportement.
  e.preventDefault();
  if (tooSoon(e)) return;
  // Focus sorti de l'écran (la page a défilé pour lire un texte) : la flèche vers lui le ramène d'abord au centre.
  if (backToFocus(dir)) return;
  if (spatialMove(dir)) return;
  // Plus rien à gauche (début d'une rangée, bouton du bord) : le rail du menu s'ouvre.
  if (dir === 'left') { openTvRail(); return; }
  // Plus rien à choisir en haut / bas (texte, infos sous les boutons de la fiche) : la page défile pour le lire.
  if (dir !== 'up' && dir !== 'down') return;
  const page = document.scrollingElement ?? document.documentElement;
  glideTo(page, 'top', page.scrollTop + (dir === 'down' ? 1 : -1) * Math.round(innerHeight * 0.4));
}

/** Tout focus donné par une vue (fiche, panneaux, code) : centré avec le même défilement doux, sans saut du navigateur. */
function onFocusIn(e: FocusEvent): void {
  if (!isTv() || !(e.target instanceof HTMLElement) || e.target === document.body || e.target.closest('#tv-rail')) return;
  rememberInRow(e.target);
  revealCentered(e.target);
}

/** focus() sans défilement instantané du navigateur : onFocusIn s'en charge, en douceur. */
function patchFocus(): void {
  const proto = HTMLElement.prototype;
  const native = proto.focus;
  proto.focus = function tvFocus(this: HTMLElement, options?: FocusOptions): void {
    native.call(this, isTv() ? { ...options, preventScroll: true } : options);
  };
}

let started = false;

export function startTvNav(): void {
  if (started) return;
  started = true;
  patchFocus();
  // Sur window, en phase de remontée : après les gestionnaires de la page (document), qui ont la priorité.
  window.addEventListener('keydown', onTvArrow);
  // Menu en rail à gauche, à la place de la barre du haut du bureau.
  mountTvRail();
  document.addEventListener('focusin', onFocusIn);
  startTvHold();
  // Focus arrêté sur une vignette : aperçu façon Netflix en haut de l'écran.
  // Chargé à part : il tire le catalogue et les bandes-annonces, inutiles aux pages sans vignettes.
  void import('./tvPeek').then((m) => m.startTvPeek(), () => {});
}
