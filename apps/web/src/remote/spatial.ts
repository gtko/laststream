/* Navigation spatiale de la télécommande : flèches du clavier ou de la télécommande en mode TV (ui/tvNav.ts) et flèches du
 * téléphone (LAST-1690, voir screen.ts). Le focus va à l'élément le plus proche dans la direction voulue, puis il est centré
 * à l'écran avec un défilement doux. Les rangées qui défilent de côté (accueil, hubs) sont traitées comme des unités :
 * - gauche / droite restent dans la rangée (au bout, on ne saute pas ailleurs) ;
 * - en entrant dans une rangée par haut / bas, on retrouve l'affiche choisie la dernière fois (sinon la plus proche en x).
 * Les vues qui gèrent déjà leurs flèches (fiche, lecteur, panneaux) passent avant. */

export type Dir = 'up' | 'down' | 'left' | 'right';

/** Cibles possibles. Les ••• et ✕ des cartes ne le sont pas (comme NAV_SEL d'events.js) : la carte reste l'unique cible. */
const FOCUSABLE = 'button:not([disabled]), a[href], details > summary, input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
/**
 * Commandes pensées pour la souris, sautées à la télécommande : options des cartes, flèches et points du bandeau,
 * flèches de défilement des rangées, liens « Tout voir » des titres de rangée (repris par le menu ; pas les onglets des hubs ni « Voir les N »), menu ••• des rangées, croix de la carte des badges, traits et flèches du carrousel des Scènes cultes (les vignettes numérotées restent), « Détail » des notes de la fiche (inutile de loin), petites commandes des lignes de Sources (OK sur la ligne ouvre ses actions, ui/sourcesTv.ts) ; et le bandeau lui-même (on va
 * directement à ses boutons). Elles restent cliquables.
 */
import { glideTo } from './glide';
export const REMOTE_SKIP = '[data-hero], .t-more, .t-remove, .hero-arrow, .hero-dot, .row-arrow, .row-link:not(.ct-more):not([data-hubtab]), .hb-more, .feat-home-x, .score-sum .ss-more, .soon-item .soon-bell, .up-bell, .ep.is-soon > .soon-bell, .ep > :is(.ep-upto, .ep-seen, .dl-ep, .ep-reveal), .pp-link, a[target="_blank"], .svc-eyebrow a, .sc-seg, .stars[role="slider"] .half, .auth-brand a, .sc-ctl .sc-arrow, .hid-x, .epg-fav, .epg-cell:is([data-past], [data-tiny]), .src-card :is(.src-handle, .src-cfg, .src-more, .ep-menu button, .set-switch, .ms-ctrl .btn)';

export interface Box { left: number; top: number; width: number; height: number }

/**
 * Marge (px) pour qu'un élément compte dans la ligne la plus proche, en haut / bas : la hauteur de l'élément le plus proche
 * (ce qui le chevauche est sur sa ligne), entre 24 et 100. Une ligne de petites pastilles ne s'étend pas à la rangée suivante.
 */
const LINE_SLACK = 100;
const lineSlack = (h: number) => Math.min(LINE_SLACK, Math.max(24, h));

/**
 * Indice du meilleur candidat depuis `from` dans la direction `dir`, ou -1. Fonction pure, testée : un candidat doit être
 * franchement de ce côté. Gauche / droite : le plus proche sur l'axe, puis le mieux aligné (l'écart latéral compte double).
 * Haut / bas : d'abord la ligne la plus proche (on ne saute jamais une rangée parce qu'une autre, plus loin, est mieux
 * alignée), puis, dans cette ligne, l'élément le mieux aligné.
 */
export function pickNext(from: Box, candidates: readonly Box[], dir: Dir): number {
  const cx = from.left + from.width / 2;
  const cy = from.top + from.height / 2;
  const vertical = dir === 'up' || dir === 'down';
  const scored: Array<{ i: number; along: number; across: number }> = [];
  candidates.forEach((b, i) => {
    const bx = b.left + b.width / 2;
    const by = b.top + b.height / 2;
    let along: number;
    let across: number;
    switch (dir) {
      case 'right': along = b.left - (from.left + from.width); across = Math.abs(by - cy); if (bx <= cx + 1) return; break;
      case 'left': along = from.left - (b.left + b.width); across = Math.abs(by - cy); if (bx >= cx - 1) return; break;
      // Haut / bas : la cible commence au-delà du milieu de l'élément actuel. Une voisine de la même rangée un peu plus
      // haute (nom sur deux lignes au casting) n'est pas « dessous » : bas filait sur l'acteur d'à côté.
      case 'down': along = b.top - (from.top + from.height); across = Math.abs(bx - cx); if (by <= cy + 1 || b.top < cy) return; break;
      default: along = from.top - (b.top + b.height); across = Math.abs(bx - cx); if (by >= cy - 1 || b.top + b.height > cy) return; break;
    }
    scored.push({ i, along: Math.max(0, along), across });
  });
  if (!scored.length) return -1;
  const first = scored.reduce((a, c) => (c.along < a.along ? c : a));
  const near = candidates[first.i] as Box;
  const slack = lineSlack(near.height);
  // Même ligne que le plus proche : à moins de `slack`, ou à cheval sur sa hauteur (tuile haute à côté de tuiles basses).
  const sameLine = (c: { i: number; along: number }) => {
    const b = candidates[c.i] as Box;
    return c.along <= first.along + slack || (b.top < near.top + near.height && b.top + b.height > near.top);
  };
  const pool = vertical ? scored.filter(sameLine) : scored;
  let best = pool[0]!;
  for (const c of pool) {
    const score = vertical ? c.across * 4 + c.along : c.along + 2 * c.across;
    const bestScore = vertical ? best.across * 4 + best.along : best.along + 2 * best.across;
    if (score < bestScore) best = c;
  }
  return best.i;
}

/**
 * Entrée dans une rangée par Haut / Bas : l'élément entièrement à l'écran le plus proche de la colonne d'où l'on vient
 * (`cx`, centre horizontal), à égalité le plus à gauche — jamais de dérive de côté (gregoire, 2026-12-12 : « haut / bas
 * me déplace parfois sur la droite »). Rien d'entier à l'écran : le plus proche quand même. Index, -1 si vide.
 */
export function pickEntry(items: readonly Box[], view: { left: number; right: number }, cx: number): number {
  let best = -1;
  let bestScore = Infinity;
  items.forEach((b, i) => {
    const inView = b.left >= view.left - 2 && b.left + b.width <= view.right + 2;
    const score = Math.abs(b.left + b.width / 2 - cx) + (inView ? 0 : 1e6);
    if (score < bestScore - 0.5) { bestScore = score; best = i; }
  });
  return best;
}

/**
 * Zone qui défile : `scroll` défilement actuel, `start` position de l'élément par rapport au bord visible, `size` sa taille,
 * `view` taille visible, `max` défilement maximal, `inset` bande masquée au début (barre du haut fixe).
 */
export interface ScrollArea { scroll: number; start: number; size: number; view: number; max: number; inset?: number }

/** Défilement qui centre un élément dans la partie visible d'une zone, borné à [0, max]. Fonction pure, testée. */
export function centeredScroll(a: ScrollArea): number {
  const inset = a.inset ?? 0;
  const want = a.scroll + a.start + a.size / 2 - (inset + (a.view - inset) / 2);
  return Math.round(Math.min(Math.max(0, want), Math.max(0, a.max)));
}

/**
 * Défilement de la page : centré, sauf pour un élément qui tient dans le premier écran (menu, bandeau de l'accueil) :
 * la page revient alors tout en haut, pour ne jamais couper le bandeau. Fonction pure, testée.
 */
export function pageScroll(a: ScrollArea): number {
  if (a.scroll + a.start + a.size <= a.view * 0.92) return 0;
  return centeredScroll(a);
}

/** Couche posée sur la page : fenêtre modale, fenêtre plein écran (éditeur de profil) ou écran « Qui regarde ? », sinon null. */
export function topLayer(): HTMLElement | null {
  const modal = document.getElementById('modal');
  if (modal && !modal.hidden) return modal;
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"], #auth')).filter((d) => !d.closest('[hidden]') && d.getClientRects().length > 0);
  return dialogs.filter((d) => d.matches('[aria-modal="true"]')).pop() ?? dialogs[0] ?? null; // la dernière ouverte est au-dessus
}

/** Couche active : la couche du dessus (la télécommande reste dedans, jamais derrière), sinon la page. */
function scope(): ParentNode {
  const top = topLayer();
  if (top) return top;
  const veil = document.querySelector('.sh-veil');
  return veil ?? document;
}

const visible = (el: Element): boolean => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && !el.closest('[hidden], [inert], [aria-hidden="true"]') && !folded(el);
};

/** Contenu d'un <details> fermé : Chrome lui garde une boîte, mais il n'est ni visible ni focalisable (sinon bas s'y bloque). */
function folded(el: Element): boolean {
  const d = el.parentElement?.closest('details');
  return !!d && !d.open && !el.closest('summary') ? true : !!d && folded(d);
}

/** Élément fixé à l'écran (barre du haut, fenêtre) : il ne défile pas avec la page. */
function pinned(el: Element): boolean {
  for (let p: Element | null = el; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).position === 'fixed') return true;
  return false;
}

/**
 * Boîte de `el` comparable entre éléments fixes et éléments de la page : en coordonnées de la page, un élément fixé
 * (barre du haut) compte comme posé tout en haut. Sans cela, « haut » depuis une rangée basse filait au menu.
 */
function boxOf(el: Element): Box {
  const r = el.getBoundingClientRect();
  const y = pinned(el) ? 0 : scrollY;
  return { left: r.left, top: r.top + y, width: r.width, height: r.height };
}

/**
 * Colonne collée sur le côté (menu des Réglages, panneau « Ajouter une rangée ») : ancêtre `position: sticky` plus étroit
 * que la moitié de l'écran. Haut / bas restent dans la colonne où l'on est : on n'y entre pas en descendant le contenu,
 * on n'en sort pas en bas de menu (gauche / droite passent d'une colonne à l'autre). Seul un collage vertical (`top`)
 * compte : la cellule « chaîne » du guide TV, collée à gauche dans chaque ligne, n'est pas une colonne.
 */
function sideColumnOf(el: Element): Element | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const cs = getComputedStyle(p);
    if (cs.position === 'sticky' && cs.top !== 'auto' && p.getBoundingClientRect().width < innerWidth / 2) return p;
  }
  return null;
}

/** Hauteur de la barre du haut fixe, qui masque le haut de la page. */
function topInset(): number {
  const bar = document.querySelector('.topbar');
  if (!bar || getComputedStyle(bar).position !== 'fixed') return 0;
  const r = bar.getBoundingClientRect();
  return r.top <= 0 && r.bottom > 0 ? r.bottom : 0;
}

const scrollsX = (el: Element): boolean => /(auto|scroll)/.test(getComputedStyle(el).overflowX);
const scrollsY = (el: Element): boolean => /(auto|scroll)/.test(getComputedStyle(el).overflowY);

/** Rangée qui peut défiler de côté et contient `el` (la plus proche), ou null. */
function rowOf(el: Element): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (scrollsX(p)) return p;
  return null;
}

/** Place du dernier élément choisi (coordonnées de la page) et page où il l'a été. */
let last: { box: Box; page: string } | null = null;

/** Retient la place sur la page de `el`, dernier élément choisi (retrouvé si le focus se perd au rendu suivant). */
export function rememberInRow(el: Element): void {
  // Titre de page focalisé par la vue (tabindex=-1) : pas une place à retrouver, sinon le focus perdu au rendu suivant
  // repartait sur l'élément voisin du titre (1re catégorie des Réglages) au lieu de l'entrée en cours.
  last = el instanceof HTMLElement && el.tabIndex < 0 ? null : { box: boxOf(el), page: location.hash };
}

/**
 * Le focus s'est perdu (bloc redessiné sous l'élément choisi : carte des badges, rangée rechargée…) : l'élément qui occupe
 * maintenant la même place, s'il y en a un à moins de 48 px.
 */
function replacementOf(all: HTMLElement[]): HTMLElement | undefined {
  if (!last || last.page !== location.hash) return undefined;
  const { box } = last;
  let best: HTMLElement | undefined;
  let bestD = 48;
  for (const el of all) {
    const b = boxOf(el);
    const d = Math.hypot(b.left - box.left, b.top - box.top);
    if (d < bestD) { bestD = d; best = el; }
  }
  return best;
}

/** Rail latéral du mode TV (ui/tvRail.ts) : il gère ses propres flèches, la navigation de la page ne l'atteint jamais. */
const IN_RAIL = '#tv-rail';

function candidates(): HTMLElement[] {
  return Array.from(scope().querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.matches(REMOTE_SKIP) && !el.closest(IN_RAIL) && visible(el));
}

/** Élément « choisi » d'un groupe : saison affichée, onglet ou filtre actif. */
// Pas l'affiche « en cours » d'une rangée (film de la fiche dans sa saga) : on y entre par la colonne, comme ailleurs.
const SELECTED = '.pill[aria-pressed="true"], [role="tab"][aria-selected="true"]';

const visibleIn = (el: Element, r: DOMRect): boolean => { const b = el.getBoundingClientRect(); return b.left >= r.left - 2 && b.right <= r.right + 2; };

function entryOf(row: HTMLElement, items: HTMLElement[], from: Box, target: HTMLElement): HTMLElement | undefined {
  const r = row.getBoundingClientRect();
  // Choix en cours de la rangée (saison affichée, filtre actif) s'il est à l'écran.
  const chosen = items.find((el) => el.matches(SELECTED) && visibleIn(el, r));
  if (chosen) return chosen;
  // Rangée de plusieurs lignes (grille du guide TV) : seulement la ligne d'arrivée.
  const t = target.getBoundingClientRect();
  const line = items.filter((el) => { const b = el.getBoundingClientRect(); return b.top < t.bottom && b.bottom > t.top; });
  const i = pickEntry(line.map((el) => el.getBoundingClientRect()), { left: r.left, right: r.right }, from.left + from.width / 2);
  return line[i];
}

/** Choix exclusif (segments des Réglages, onglets) : en y arrivant d'en haut ou d'en bas, le choix en cours. */
function chosenIn(target: HTMLElement, cur: HTMLElement, others: HTMLElement[]): HTMLElement | undefined {
  const group = target.closest('[role="radiogroup"], [role="tablist"], [role="group"]');
  const chosen = group && !group.contains(cur) ? others.find((el) => group.contains(el) && el.matches('[aria-checked="true"], [aria-selected="true"], [aria-pressed="true"]')) : undefined;
  return chosen ?? firstBox(target, cur, others);
}

/** Cases d'un code (une case par chiffre, côte à côte) : on y entre par la première case vide, sinon la première. */
function firstBox(target: HTMLElement, cur: HTMLElement, others: HTMLElement[]): HTMLElement | undefined {
  const box = target.parentElement;
  if (!(target instanceof HTMLInputElement) || !box || box.contains(cur)) return undefined;
  const boxes = others.filter((el): el is HTMLInputElement => el.parentElement === box && el instanceof HTMLInputElement);
  if (boxes.length < 2) return undefined;
  return boxes.find((el) => !el.value) ?? boxes[0];
}

function nextFrom(cur: HTMLElement, all: HTMLElement[], dir: Dir): HTMLElement | undefined {
  const others = all.filter((el) => el !== cur && !cur.contains(el));
  const from = boxOf(cur);
  const row = rowOf(cur);
  const horizontal = dir === 'left' || dir === 'right';
  // Gauche / droite : dans une rangée, on y reste ; ailleurs, seulement sur la même ligne. Au bout, rien ne bouge.
  const sameLine = (b: Box) => b.top < from.top + from.height && b.top + b.height > from.top;
  const line = () => others.filter((el) => sameLine(boxOf(el)));
  const column = sideColumnOf(cur);
  const pool = !horizontal ? others.filter((el) => sideColumnOf(el) === column) : row ? others.filter((el) => row.contains(el)) : line();
  let target = pool[pickNext(from, pool.map(boxOf), dir)];
  // Bout de rangée : petite bande qui ne défile pas (saisons) → boutons voisins de la même ligne ; rangée qui défile → ce
  // qui est posé à côté d'elle sur la ligne (clavier de la recherche TV), sinon rien (tvNav ouvre alors le menu).
  if (!target && horizontal && row) {
    const r = row.getBoundingClientRect();
    const still = row.scrollWidth <= row.clientWidth + 1;
    const beside = (el: HTMLElement) => { const b = el.getBoundingClientRect(); return dir === 'left' ? b.right <= r.left + 1 : b.left >= r.right - 1; };
    const same = line().filter((el) => !row.contains(el) && (still || beside(el)));
    target = same[pickNext(from, same.map(boxOf), dir)];
  }
  if (!target || horizontal) return target;
  const chosen = chosenIn(target, cur, others);
  if (chosen) return chosen;
  const into = rowOf(target);
  return into && into !== row ? entryOf(into, others.filter((el) => into.contains(el)), from, target) ?? target : target;
}

/** Rien de choisi : le bouton principal visible, sinon le premier élément visible en haut à gauche, hors barre du haut. */
function firstOnScreen(all: HTMLElement[], auto = false): HTMLElement | undefined {
  const page = all.filter((el) => !pinned(el));
  // Focus donné tout seul (page qui s'ouvre, titre quitté) : jamais la barre ou les onglets fixes, même quand la page n'a
  // encore rien à l'écran (chargement) ; le premier élément qui arrivera l'aura (keepFocus de tvNav).
  if (auto && !page.length) return undefined;
  const onScreen = (page.length ? page : all).filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; });
  // Le bouton principal de l'écran d'abord (Lecture du bandeau ou de la fiche).
  // Puis l'entrée en cours d'un menu (catégorie des Réglages, onglet choisi) : on reprend là où l'écran en est.
  const main = onScreen.find((el) => el.matches('.btn-primary, [data-play]')) ?? onScreen.find((el) => el.matches('[aria-current="true"], [aria-selected="true"]'));
  if (main) return main;
  return (onScreen.length ? onScreen : all).sort((a, b) => { const ra = a.getBoundingClientRect(); const rb = b.getBoundingClientRect(); return ra.top - rb.top || ra.left - rb.left; })[0];
}

/**
 * Pas vertical en cours (haut / bas) : une rangée où l'on entre ne glisse pas de côté si l'élément y est déjà entier.
 * Sinon chaque aller-retour entre deux rangées recentrait l'une puis l'autre, et les rangées avançaient toutes seules
 * (gregoire, 2026-12-12 : « juste en faisant haut bas, il fait avancer de beaucoup les lignes »).
 */
let holdX = false;

type Mover = (box: Element, axis: 'left' | 'top', v: number) => void;

/** Centre `el` dans la zone qui défile `p` (sur chaque axe où elle défile). */
function centerIn(el: Element, p: HTMLElement, move: Mover): void {
  const x = scrollsX(p) && p.scrollWidth > p.clientWidth + 1;
  const y = scrollsY(p) && p.scrollHeight > p.clientHeight + 1;
  if (!x && !y) return;
  const r = el.getBoundingClientRect();
  const pr = p.getBoundingClientRect();
  const whole = r.left >= pr.left + p.clientLeft - 1 && r.right <= pr.left + p.clientLeft + p.clientWidth + 1;
  if (x && !(holdX && whole)) move(p, 'left', centeredScroll({ scroll: p.scrollLeft, start: r.left - pr.left - p.clientLeft, size: r.width, view: p.clientWidth, max: p.scrollWidth - p.clientWidth }));
  if (y) move(p, 'top', centeredScroll({ scroll: p.scrollTop, start: r.top - pr.top - p.clientTop, size: r.height, view: p.clientHeight, max: p.scrollHeight - p.clientHeight }));
}

/** Centre `el` dans chaque zone qui défile autour de lui, puis dans la page, avec un défilement doux. */
export function revealCentered(el: Element, behavior: ScrollBehavior = 'smooth'): void {
  // Défilement doux : glideTo (remote/glide.ts) suit une cible qui change sans repartir de l'arrêt (touche maintenue).
  const move: Mover = (box, axis, v) => {
    if (behavior === 'smooth') glideTo(box, axis, v);
    else if (axis === 'top') box.scrollTop = v;
    else box.scrollLeft = v;
  };
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) centerIn(el, p, move);
  const page = document.scrollingElement ?? document.documentElement;
  const r = el.getBoundingClientRect();
  // Élément fixé à l'écran (barre du haut, fenêtre) : la page ne bouge pas.
  // Rangée posée en bas par l'aperçu du mode TV (ui/tvPeek.ts, classe tp-row) : seule la rangée défile, sinon la page
  // remontait pour centrer la vignette puis redescendait sous l'aperçu à chaque pas vers la droite.
  if (pinned(el) || el.closest('.tp-row')) return;
  const top = pageScroll({ scroll: page.scrollTop, start: r.top, size: r.height, view: innerHeight, max: page.scrollHeight - innerHeight, inset: topInset() });
  if (Math.abs(top - page.scrollTop) > 1) move(page, 'top', top);
}

/** Vrai si `el` a une boîte (ni masqué ni retiré de la mise en page). */
const shown = (el: Element): boolean => { const r = el.getBoundingClientRect(); return r.width > 0 || r.height > 0; };

/** Donne le focus au bouton principal de l'écran (sortie du rail TV, page qui vient de s'ouvrir) ; vrai si un élément l'a reçu. */
export function focusFirstOnScreen(auto = false): boolean {
  const all = candidates();
  // Focus perdu dans un nouveau rendu : l'élément revenu à la même place d'abord, sinon le premier de l'écran.
  const target = replacementOf(all) ?? firstOnScreen(all, auto);
  if (!target) return false;
  target.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
  rememberInRow(target);
  revealCentered(target);
  return true;
}

/** Déplace le focus ; vrai si un élément l'a reçu. */
export function spatialMove(dir: Dir): boolean {
  const all = candidates();
  if (!all.length) return false;
  const active = document.activeElement;
  // Élément focalisé hors de la liste (titre de page focalisé par la vue, tabindex=-1) : point de départ quand même,
  // sinon « bas » depuis le titre partait de l'élément le plus proche… dans la barre du haut.
  const held = active instanceof HTMLElement && active !== document.body && active.isConnected && shown(active);
  const cur = held && (all.includes(active) || !pinned(active)) ? active : null;
  // Rien de focalisé (focus perdu dans un nouveau rendu, page ouverte) : la touche redonne le focus, sans encore bouger —
  // à l'élément revenu à la même place, sinon au premier élément à l'écran.
  const target = cur ? nextFrom(cur, all, dir) : replacementOf(all) ?? firstOnScreen(all);
  if (!target) return false;
  holdX = !!cur && (dir === 'up' || dir === 'down');
  try {
    // Focus « visible » : l'anneau s'affiche même si le dernier geste sur l'écran était un clic (voir visibleFocus.ts).
    target.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
    rememberInRow(target);
    revealCentered(target);
  } finally {
    holdX = false;
  }
  return true;
}
