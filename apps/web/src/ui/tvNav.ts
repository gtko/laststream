/* Navigation à la télécommande en mode TV (<html data-device="tv">) : une seule règle sur toutes les pages, que les flèches
 * viennent de la télécommande d'une TV Android ou LG, du clavier d'un ordinateur (interface TV forcée pour l'essai) ou du
 * téléphone télécommande (remote/screen.ts rejoue ses touches ici).
 * Avant : hors de la fiche, personne ne prenait les flèches. Sur Android TV, la WebView déplaçait alors le focus elle-même,
 * sur chaque bouton de la page (flèches du bandeau, ••• des rangées…), et ne défilait que du strict nécessaire ; au clavier
 * d'un ordinateur, rien ne bougeait.
 * Maintenant : les vues qui gèrent déjà leurs flèches (fiche, lecteur, panneaux TV, Réglages) passent d'abord ; sinon la
 * navigation spatiale (remote/spatial.ts) choisit l'élément, qui est centré à l'écran avec un défilement doux. */
import { isPlayerFull } from '../player/sessionLoader';
import { focusFirstOnScreen, rememberInRow, revealCentered, spatialMove, topLayer, type Dir } from '../remote/spatial';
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
  if (t.matches('select, textarea, [contenteditable="true"]')) return true;
  // Curseur horizontal (note en étoiles, volume) : ← → règlent la valeur, haut / bas en sortent.
  if (t.matches('[role="slider"]:not([aria-orientation="vertical"]), input[type="range"]')) return dir === 'left' || dir === 'right';
  if (!(t instanceof HTMLInputElement) || (dir !== 'left' && dir !== 'right')) return false;
  // Champ de texte : ← → déplacent le curseur, sauf au bord du texte, où ils passent au voisin (case de code PIN, champ
  // vide, fin du nom) — sinon la télécommande restait coincée dans le champ.
  let at: number | null = null;
  try { at = t.selectionStart; } catch { at = null; }
  if (at === null || t.selectionEnd !== at) return at !== null;
  return dir === 'left' ? at > 0 : at < t.value.length;
}

let lastMove = 0;

const playerShown = (): boolean => isPlayerFull() || !(document.getElementById('player')?.hidden ?? true);

/**
 * Focus perdu (bloc redessiné, page ouverte sans focus) : à la télécommande il y a toujours un élément choisi, on le
 * redonne aussitôt au lieu d'attendre une touche. Jamais sous le lecteur.
 */
let refocusQueued = false;
export function keepFocus(): void {
  if (refocusQueued) return;
  refocusQueued = true;
  requestAnimationFrame(() => {
    refocusQueued = false;
    const a = document.activeElement;
    // Focus perdu, ou resté sur le titre de la page faute d'élément au rendu (la page se remplit après coup).
    const lost = !a || a === document.body || (a instanceof HTMLElement && isTitle(a));
    if (isTv() && lost && !playerShown()) focusFirstOnScreen(true);
  });
}

/** Flèche que la page a déjà traitée, ou qu'il faut lui laisser (combinaison, champ, lecteur en plein écran, chaîne en direct). */
function leftToPage(e: KeyboardEvent, dir: Dir): boolean {
  if (!isTv() || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || keepsArrows(e.target, dir)) return true;
  return playerShown();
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
  if (dir === 'left') { if (!topLayer()) openTvRail(); return; }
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
  // Titre de page focalisé par la vue (lecteurs d'écran) : à la télécommande, le focus part sur le premier élément de
  // l'écran, comme une page qui s'ouvre sur Netflix.
  const h = e.target;
  if (isTitle(h)) leaveTitle(h);
}

const isTitle = (h: HTMLElement): boolean => h.tabIndex < 0 && h.matches('h1, h2, h3, [role="heading"]');

/**
 * Quitte le titre focalisé : premier élément de l'écran, sinon (page vide ou encore en chargement) plus de focus du tout ;
 * keepFocus le donnera au premier élément qui arrive (observation du DOM).
 */
function leaveTitle(h: HTMLElement): void {
  requestAnimationFrame(() => {
    if (document.activeElement === h && !focusFirstOnScreen(true)) h.blur();
  });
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
let railOn = false;

/**
 * `rail` faux : écrans d'avant l'application (« Qui regarde ? », éditeur de profil), navigation sans le menu, posé par
 * l'appel suivant une fois le profil choisi.
 */
export function startTvNav(rail = true): void {
  // Menu en rail à gauche, à la place de la barre du haut du bureau.
  if (rail && !railOn) {
    railOn = true;
    mountTvRail();
  }
  if (started) return;
  started = true;
  patchFocus();
  // Sur window, en phase de remontée : après les gestionnaires de la page (document), qui ont la priorité.
  window.addEventListener('keydown', onTvArrow);
  document.addEventListener('focusin', onFocusIn);
  startTvHold();
  // Champs de texte, sur tous les écrans (éditeur de profil compris) : clavier du téléphone (panneau « Saisir », saisie
  // directe si un téléphone est déjà connecté). Rien sur l'écran de connexion, sans compte à appairer.
  void import('./tvInput').then((m) => m.startTvInput(), () => {});
  // Titre focalisé par la première vue avant le chargement de ce module : même traitement qu'au focusin.
  const a = document.activeElement;
  if (isTv() && a instanceof HTMLElement && isTitle(a)) leaveTitle(a);
  new MutationObserver(keepFocus).observe(document.body, { childList: true, subtree: true });
  keepFocus();
  // Focus arrêté sur une vignette : aperçu façon Netflix en haut de l'écran.
  // Chargé à part : il tire le catalogue et les bandes-annonces, inutiles aux pages sans vignettes.
  void import('./tvPeek').then((m) => m.startTvPeek(), () => {});
  // Légende des touches en bas de l'écran : ce que fait la télécommande sur l'élément choisi.
  void import('./keyLegend').then((m) => m.startKeyLegend('tv'), () => {});
}
