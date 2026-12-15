/* Navigation spatiale de la télécommande : flèches du clavier ou de la télécommande en mode TV (ui/tvNav.ts) et flèches du
 * téléphone (LAST-1690, voir screen.ts).
 * Voies rapides O(1) :
 * - Gauche / droite dans une rangée (.row, .cast-row, .vid-row, .f-posters, .wk-track…) : voisin DOM direct (zéro
 *   querySelectorAll, zéro getComputedStyle, zéro getBoundingClientRect).
 * - Haut / bas entre sections de rangées (.hb / .row-section) : section voisine directe par indice de colonne.
 * - Repli spatial sur la géométrie (boîtes de dialogue, réglages, grilles libres) avec caches par coup. */

import { glideTo } from './glide';

export type Dir = 'up' | 'down' | 'left' | 'right';

/** Cibles possibles. Les ••• et ✕ des cartes ne le sont pas (comme NAV_SEL d'events.js) : la carte reste l'unique cible. */
const FOCUSABLE = 'button:not([disabled]), a[href], details > summary, input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
/**
 * Commandes pensées pour la souris, sautées à la télécommande : options des cartes, flèches et points du bandeau,
 * flèches de défilement des rangées, liens « Tout voir » des titres de rangée, menu ••• des rangées, croix des badges,
 * petites commandes de Sources et d'épisodes ; elles restent cliquables à la souris.
 */
export const REMOTE_SKIP = '[data-hero], .t-more, .t-remove, .hero-arrow, .hero-dot, .row-arrow, .row-link:not(.ct-more):not([data-hubtab]), .hb-more, .feat-home-x, .score-sum .ss-more, .soon-item .soon-bell, .up-bell, .ep.is-soon > .soon-bell, .ep > :is(.ep-upto, .ep-seen, .dl-ep, .ep-reveal), .pp-link, a[target="_blank"], .svc-eyebrow a, .sc-seg, .stars[role="slider"] .half, .auth-brand a, .sc-ctl .sc-arrow, .hid-x, .epg-fav, .epg-cell:is([data-past], [data-tiny]), .src-card :is(.src-handle, .src-cfg, .src-more, .ep-menu button, .set-switch, .ms-ctrl .btn)';

/** Conteneurs à défilement horizontal reconnus sans getComputedStyle. */
const FAST_ROW = '.row, .cast-row, .vid-row, .f-posters, .wk-track, .ch-row, .tvh-zap, [data-hscroll]';
/** Rangées TV glissées par GPU translate3d (ancrage fixe à gauche). */
const TV_GPU_RAIL = '.row, .cast-row, .vid-row, .f-posters, .wk-track';
/** Conteneurs fixes connus sans getComputedStyle. */
const FAST_PINNED = '.topbar, #modal, #tv-rail, #tv-peek, [data-pinned]';
/** Zones de contenu défilant jamais fixes ni colonnes latérales. */
const FAST_CONTENT = '#main > .rows, .row-section, .hb';
/** Colonnes latérales collées connues sans getComputedStyle. */
const FAST_SIDE_COL = '[data-side-col], .set-nav';
/** Conteneurs exclus de la navigation. */
const HIDDEN_ANCESTOR = '[hidden], [inert], [aria-hidden="true"]';
/** Rail latéral du mode TV (ui/tvRail.ts) : il gère ses propres flèches. */
const IN_RAIL = '#tv-rail';
/** Élément « choisi » d'un groupe : saison affichée, onglet ou filtre actif. */
const SELECTED = '.pill[aria-pressed="true"], [role="tab"][aria-selected="true"]';

export interface Box { left: number; top: number; width: number; height: number }
export interface ScrollArea { scroll: number; start: number; size: number; view: number; max: number; inset?: number }

const LINE_SLACK = 100;
const lineSlack = (h: number) => Math.min(LINE_SLACK, Math.max(24, h));

/** Vrai en mode TV (<html data-device="tv">). */
const isTv = (): boolean => document.documentElement.dataset.device === 'tv';

/** Garde contre la double exécution (spatialMove appelle focus() qui émet focusin synchroniquement). */
let moving = false;
export const isSpatialMoving = (): boolean => moving;

function scoreCandidate(from: Box, b: Box, dir: Dir): { along: number; across: number } | null {
  const cx = from.left + from.width / 2;
  const cy = from.top + from.height / 2;
  const bx = b.left + b.width / 2;
  const by = b.top + b.height / 2;
  if (dir === 'right') return bx <= cx + 1 ? null : { along: Math.max(0, b.left - (from.left + from.width)), across: Math.abs(by - cy) };
  if (dir === 'left') return bx >= cx - 1 ? null : { along: Math.max(0, from.left - (b.left + b.width)), across: Math.abs(by - cy) };
  if (dir === 'down') return by <= cy + 1 || b.top < cy ? null : { along: Math.max(0, b.top - (from.top + from.height)), across: Math.abs(bx - cx) };
  return by >= cy - 1 || b.top + b.height > cy ? null : { along: Math.max(0, from.top - (b.top + b.height)), across: Math.abs(bx - cx) };
}

/**
 * Indice du meilleur candidat depuis `from` dans la direction `dir`, ou -1. Fonction pure, testée.
 */
export function pickNext(from: Box, candidates: readonly Box[], dir: Dir): number {
  const vertical = dir === 'up' || dir === 'down';
  const scored: Array<{ i: number; along: number; across: number }> = [];
  candidates.forEach((b, i) => {
    const s = scoreCandidate(from, b, dir);
    if (s) scored.push({ i, ...s });
  });
  if (!scored.length) return -1;
  const first = scored.reduce((a, c) => (c.along < a.along ? c : a));
  const near = candidates[first.i] as Box;
  const slack = lineSlack(near.height);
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

/** Entrée dans une rangée par Haut / Bas : l'élément entièrement à l'écran le plus proche de la colonne `cx`. */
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

/** Défilement qui centre un élément dans la partie visible d'une zone, borné à [0, max]. Fonction pure, testée. */
export function centeredScroll(a: ScrollArea): number {
  const inset = a.inset ?? 0;
  const want = a.scroll + a.start + a.size / 2 - (inset + (a.view - inset) / 2);
  return Math.round(Math.min(Math.max(0, want), Math.max(0, a.max)));
}

/** Défilement de la page : centré, sauf dans le premier écran (bandeau entier). Fonction pure, testée. */
export function pageScroll(a: ScrollArea): number {
  if (a.scroll + a.start + a.size <= a.view * 0.92) return 0;
  return centeredScroll(a);
}

/** Couche posée sur la page : fenêtre modale, fenêtre plein écran ou écran « Qui regarde ? », sinon null. */
export function topLayer(): HTMLElement | null {
  const modal = document.getElementById('modal');
  if (modal && !modal.hidden) return modal;
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"], #auth')).filter((d) => !d.closest('[hidden]') && d.getClientRects().length > 0);
  return dialogs.filter((d) => d.matches('[aria-modal="true"]')).pop() ?? dialogs[0] ?? null;
}

function scope(): ParentNode {
  const top = topLayer();
  if (top) return top;
  const veil = document.querySelector('.sh-veil');
  return veil ?? document;
}

function folded(el: Element): boolean {
  const d = el.parentElement?.closest('details');
  return !!d && !d.open && !el.closest('summary') ? true : !!d && folded(d);
}

const visible = (el: Element): boolean => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && !el.closest(HIDDEN_ANCESTOR) && !folded(el);
};

// ---------- Helpers O(1) + caches par coup (évitent les tempêtes getComputedStyle) ----------
let pinCache: WeakMap<Element, boolean> | null = null;
let sideCache: WeakMap<Element, Element | null> | null = null;

function withMoveCaches<T>(fn: () => T): T {
  pinCache = new WeakMap();
  sideCache = new WeakMap();
  try { return fn(); } finally { pinCache = null; sideCache = null; }
}

function isFixedNode(p: Element): boolean {
  if (p instanceof HTMLElement && p.style.position) return p.style.position === 'fixed';
  return getComputedStyle(p).position === 'fixed';
}

function pinned(el: Element): boolean {
  if (el.closest(FAST_PINNED)) return true;
  if (el.closest(FAST_CONTENT)) return false;
  for (let p: Element | null = el; p && p !== document.body; p = p.parentElement) {
    if (pinCache?.has(p)) { if (pinCache.get(p)) return true; continue; }
    const f = isFixedNode(p);
    pinCache?.set(p, f);
    if (f) return true;
  }
  return false;
}

function boxOf(el: Element): Box {
  const r = el.getBoundingClientRect();
  const y = pinned(el) ? 0 : scrollY;
  return { left: r.left, top: r.top + y, width: r.width, height: r.height };
}

function isStickySideNode(p: Element): boolean {
  if (p instanceof HTMLElement && p.style.position) {
    if (p.style.position !== 'sticky') return false;
    return !!p.style.top && p.style.top !== 'auto' && p.getBoundingClientRect().width < innerWidth / 2;
  }
  const cs = getComputedStyle(p);
  return cs.position === 'sticky' && cs.top !== 'auto' && p.getBoundingClientRect().width < innerWidth / 2;
}

function sideColumnOf(el: Element): Element | null {
  if (el.closest(FAST_CONTENT)) return null;
  const fast = el.closest(FAST_SIDE_COL);
  if (fast) return fast;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (sideCache?.has(p)) { const hit = sideCache.get(p); if (hit) return hit; continue; }
    const hit = isStickySideNode(p) ? p : null;
    sideCache?.set(p, hit);
    if (hit) return hit;
  }
  return null;
}

// Cache de la hauteur de barre fixe (.topbar), invalidé au redimensionnement ou changement de nœud.
let cachedTopBar: Element | null = null;
let cachedTopW = -1;
let cachedTopInset = 0;
if (typeof window !== 'undefined') {
  window.addEventListener('resize', () => { cachedTopW = -1; }, { passive: true });
}

function topInset(): number {
  const bar = document.querySelector('.topbar');
  if (!bar) { cachedTopBar = null; cachedTopInset = 0; return 0; }
  if (bar === cachedTopBar && cachedTopW === innerWidth) return cachedTopInset;
  if (!isFixedNode(bar)) { cachedTopBar = bar; cachedTopW = innerWidth; cachedTopInset = 0; return 0; }
  const r = bar.getBoundingClientRect();
  cachedTopBar = bar;
  cachedTopW = innerWidth;
  cachedTopInset = r.top <= 0 && r.bottom > 0 ? r.bottom : 0;
  return cachedTopInset;
}

const scrollsX = (el: Element): boolean => {
  if (el.matches(FAST_ROW)) return true;
  if (el instanceof HTMLElement && el.style.overflowX) return /(auto|scroll)/.test(el.style.overflowX);
  if (el.closest(FAST_CONTENT)) return false;
  return /(auto|scroll)/.test(getComputedStyle(el).overflowX);
};
const scrollsY = (el: Element): boolean => {
  if (el instanceof HTMLElement && el.style.overflowY) return /(auto|scroll)/.test(el.style.overflowY);
  if (el.closest(FAST_CONTENT)) return false;
  return /(auto|scroll)/.test(getComputedStyle(el).overflowY);
};

function rowOf(el: Element): HTMLElement | null {
  const fast = el.closest<HTMLElement>(FAST_ROW);
  if (fast) return fast;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (p.style.overflowX ? /(auto|scroll)/.test(p.style.overflowX) : scrollsX(p)) return p;
  }
  return null;
}

// ---------- Voies rapides O(1) dans les rangées et sections ----------

function slotOf(el: Element, row: HTMLElement): HTMLElement | null {
  let n: Element | null = el;
  while (n && n.parentElement !== row) n = n.parentElement;
  return n instanceof HTMLElement ? n : null;
}

function focusableInSlot(slot: Element): HTMLElement | null {
  if (!(slot instanceof HTMLElement) || slot.hidden || slot.hasAttribute('inert') || slot.getAttribute('aria-hidden') === 'true') return null;
  if (slot.matches(FOCUSABLE) && !slot.matches(REMOTE_SKIP)) return slot;
  const inner = slot.querySelector<HTMLElement>(FOCUSABLE);
  if (inner && !inner.matches(REMOTE_SKIP) && !inner.closest(HIDDEN_ANCESTOR)) return inner;
  return null;
}

function rowSlots(row: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let c = row.firstElementChild; c; c = c.nextElementSibling) {
    const f = focusableInSlot(c);
    if (f) out.push(f);
  }
  return out;
}

function indexInRow(cur: HTMLElement, row: HTMLElement): number {
  const s = slotOf(cur, row);
  if (!s) return 0;
  let i = 0;
  for (let p = s.previousElementSibling; p; p = p.previousElementSibling) {
    if (focusableInSlot(p)) i++;
  }
  return i;
}

/** Colonne d'un jour de la frise « Sorties de la semaine » (plusieurs affiches par emplacement) : on avance
 * d'abord d'élément en élément dans l'emplacement, sinon droite sautait d'une colonne à la suivante. */
function stepInSlot(cur: HTMLElement, slot: HTMLElement, dir: 'left' | 'right'): HTMLElement | null {
  if (slot === cur) return null;
  const items = slotItems(slot);
  const i = items.findIndex((el) => el === cur || el.contains(cur));
  if (i < 0) return null;
  return items[dir === 'right' ? i + 1 : i - 1] ?? null;
}

function slotItems(slot: HTMLElement): HTMLElement[] {
  return Array.from(slot.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.matches(REMOTE_SKIP) && !el.closest(HIDDEN_ANCESTOR));
}

function lastInSlot(slot: HTMLElement): HTMLElement | null {
  const items = slotItems(slot);
  return items[items.length - 1] ?? null;
}

/** Gauche / droite O(1) dans une rangée connue : voisin DOM direct, zéro scan du document. */
function fastRowStep(cur: HTMLElement, row: HTMLElement, dir: 'left' | 'right'): HTMLElement | null | undefined {
  const slot = slotOf(cur, row);
  if (!slot) return undefined;
  const grouped = row.matches('.wk-track');
  const inSlot = grouped ? stepInSlot(cur, slot, dir) : null;
  if (inSlot) return inSlot;
  let next: Element | null = dir === 'right' ? slot.nextElementSibling : slot.previousElementSibling;
  while (next) {
    // Jour précédent de la frise : on y entre par sa dernière affiche.
    const f = grouped && dir === 'left' && next instanceof HTMLElement ? lastInSlot(next) ?? focusableInSlot(next) : focusableInSlot(next);
    if (f) return f;
    next = dir === 'right' ? next.nextElementSibling : next.previousElementSibling;
  }
  // Bout d'une rangée plein cadre (accueil, hubs) : rien à côté, on évite le scan complet du document.
  if (row.closest('.row-section, .hb') && !row.closest('.tvs')) return null;
  return undefined;
}

function hydrateIfVirt(block: HTMLElement): void {
  if (block.dataset.virt === '1') block.dispatchEvent(new CustomEvent('ls-hydrate-block', { bubbles: true }));
}

/** Élément de la rangée le plus proche de la colonne `cx` (centre horizontal) : une seule rangée lue, pas le document. */
export function nearestToColumn(items: readonly HTMLElement[], cx: number): HTMLElement | null {
  let best: HTMLElement | null = null;
  let bestD = Infinity;
  for (const el of items) {
    const r = el.getBoundingClientRect();
    const d = Math.abs(r.left + r.width / 2 - cx);
    if (d < bestD) { bestD = d; best = el; }
  }
  return best;
}

/** Sans rangée de cartes (encart, état vide) : sur la ligne d'entrée (la plus haute en descendant, la plus basse en
 * montant), l'élément le plus proche de la colonne. */
function entryInBlock(sec: HTMLElement, cx: number, dir: 'up' | 'down'): HTMLElement | null {
  const all = Array.from(sec.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((b) => !b.matches(REMOTE_SKIP) && !b.closest(HIDDEN_ANCESTOR));
  if (all.length < 2) return all[0] ?? null;
  const boxes = all.map((el) => ({ el, r: el.getBoundingClientRect() }));
  const edge = dir === 'down' ? Math.min(...boxes.map((b) => b.r.top)) : Math.max(...boxes.map((b) => b.r.bottom));
  const line = boxes.filter((b) => (dir === 'down' ? b.r.top - edge : edge - b.r.bottom) < 8).map((b) => b.el);
  return nearestToColumn(line, cx);
}

/** Bloc à plusieurs rangées : on entre par sa première en descendant, par sa dernière en montant. */
function entryInRows(rows: HTMLElement[], cx: number, dir: 'up' | 'down'): HTMLElement | null {
  for (const r of dir === 'down' ? rows : rows.reverse()) {
    const t = firstFocusableInSection(r, cx, dir);
    if (t) return t;
  }
  return null;
}

function firstFocusableInSection(sec: HTMLElement, cx: number, dir: 'up' | 'down'): HTMLElement | null {
  hydrateIfVirt(sec);
  const inner = sec.matches('.row-section') ? [] : Array.from(sec.querySelectorAll<HTMLElement>('.row-section')).filter((r) => !r.closest(HIDDEN_ANCESTOR));
  if (inner.length > 1) return entryInRows(inner, cx, dir);
  const row = sec.querySelector<HTMLElement>(FAST_ROW);
  const items = row && !row.closest(HIDDEN_ANCESTOR) ? rowSlots(row) : [];
  // On entre par l'élément le plus proche de la colonne (règle tvnav : haut/bas ne dérive pas de côté). Un indice de
  // colonne retenu par rangée dérivait dès que les tuiles n'ont pas la même largeur ou que la rangée a défilé.
  if (items.length) return items.find((el) => el.matches(SELECTED)) ?? nearestToColumn(items, cx);
  // Rangée sans carte focalisable : on s'arrête sur son bouton (« Tout voir », action) plutôt que de la sauter.
  return entryInBlock(sec, cx, dir);
}

function adjacentSection(section: HTMLElement, dir: 'up' | 'down'): HTMLElement | null {
  let sib: Element | null = dir === 'down' ? section.nextElementSibling : section.previousElementSibling;
  while (sib) {
    if (sib instanceof HTMLElement && !sib.hidden && !sib.hasAttribute('inert') && sib.getAttribute('aria-hidden') !== 'true') {
      if (sib.matches('.hb, .row-section') && sib.firstElementChild) return sib;
    }
    sib = dir === 'down' ? sib.nextElementSibling : sib.previousElementSibling;
  }
  return null;
}

/** Première section voisine (dans le sens) qui a de quoi prendre le focus. */
function nextSectionTarget(from: HTMLElement, cx: number, dir: 'up' | 'down'): HTMLElement | null {
  for (let s = adjacentSection(from, dir); s; s = adjacentSection(s, dir)) {
    const target = firstFocusableInSection(s, cx, dir);
    if (target) return target;
  }
  return null;
}

/** Haut / bas O(1) entre sections de rangées (.hb / .row-section) par indice de colonne. */
function fastSectionStep(cur: HTMLElement, dir: 'up' | 'down'): HTMLElement | undefined {
  if (topLayer()) return undefined;
  const hb = cur.closest<HTMLElement>('.hb');
  const rowSec = cur.closest<HTMLElement>('.row-section');
  const sec = hb ?? rowSec;
  if (!sec || !sec.parentElement) return undefined;
  const r = cur.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  // Un bloc d'accueil (.hb) peut porter plusieurs rangées (sélections éditoriales…) : on passe d'abord à la rangée
  // voisine dans le même bloc, sinon bas sautait toutes les rangées du bloc d'un coup.
  const levels = rowSec && hb && hb.contains(rowSec) && rowSec !== hb ? [rowSec, hb] : [sec];
  for (const level of levels) {
    const target = nextSectionTarget(level, cx, dir);
    if (target) return target;
  }
  // Au-dessus de la première rangée d'accueil : bouton principal du bandeau (si visible).
  if (dir === 'up' && sec.parentElement.classList.contains('rows')) {
    const heroBtn = document.querySelector<HTMLElement>('.hero-slide.is-current .hero-actions :is(button, a[href]):not([disabled])');
    if (heroBtn && !heroBtn.closest(HIDDEN_ANCESTOR)) return heroBtn;
  }
  return undefined;
}

// ---------- Mémoire de position & repli spatial ----------
let last: { box: Box | null; page: string; row?: HTMLElement | null; col?: number } | null = null;

/** Retient la place sur la page de `el`, dernier élément choisi. */
export function rememberInRow(el: Element): void {
  if (el instanceof HTMLElement && el.tabIndex < 0) { last = null; return; }
  const fastRow = el.closest<HTMLElement>(FAST_ROW);
  if (fastRow && el instanceof HTMLElement) {
    const col = indexInRow(el, fastRow);
    if (isTv()) { last = { box: null, page: location.hash, row: fastRow, col }; return; }
  }
  last = { box: boxOf(el), page: location.hash };
}

function replacementOf(all: HTMLElement[]): HTMLElement | undefined {
  if (!last || last.page !== location.hash) return undefined;
  if (last.row && last.row.isConnected) {
    const items = rowSlots(last.row);
    if (items.length) return items[Math.min(last.col ?? 0, items.length - 1)];
  }
  if (!last.box) return undefined;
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

function candidates(): HTMLElement[] {
  return Array.from(scope().querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.matches(REMOTE_SKIP) && !el.closest(IN_RAIL) && visible(el));
}

const visibleIn = (el: Element, r: DOMRect): boolean => { const b = el.getBoundingClientRect(); return b.left >= r.left - 2 && b.right <= r.right + 2; };

function entryOf(row: HTMLElement, items: HTMLElement[], from: Box, target: HTMLElement): HTMLElement | undefined {
  const r = row.getBoundingClientRect();
  const chosen = items.find((el) => el.matches(SELECTED) && visibleIn(el, r));
  if (chosen) return chosen;
  const t = target.getBoundingClientRect();
  const line = items.filter((el) => { const b = el.getBoundingClientRect(); return b.top < t.bottom && b.bottom > t.top; });
  const i = pickEntry(line.map((el) => el.getBoundingClientRect()), { left: r.left, right: r.right }, from.left + from.width / 2);
  return line[i];
}

function chosenIn(target: HTMLElement, cur: HTMLElement, others: HTMLElement[]): HTMLElement | undefined {
  const group = target.closest('[role="radiogroup"], [role="tablist"], [role="group"]');
  const chosen = group && !group.contains(cur) ? others.find((el) => group.contains(el) && el.matches('[aria-checked="true"], [aria-selected="true"], [aria-pressed="true"]')) : undefined;
  return chosen ?? firstBox(target, cur, others);
}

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
  const sameLine = (b: Box) => b.top < from.top + from.height && b.top + b.height > from.top;
  const line = () => others.filter((el) => sameLine(boxOf(el)));
  const column = sideColumnOf(cur);
  const pool = !horizontal ? others.filter((el) => sideColumnOf(el) === column) : row ? others.filter((el) => row.contains(el)) : line();
  let target = pool[pickNext(from, pool.map(boxOf), dir)];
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

function firstOnScreen(all: HTMLElement[], auto = false): HTMLElement | undefined {
  const page = all.filter((el) => !pinned(el));
  if (auto && !page.length) return undefined;
  const onScreen = (page.length ? page : all).filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; });
  const main = onScreen.find((el) => el.matches('.btn-primary, [data-play]')) ?? onScreen.find((el) => el.matches('[aria-current="true"], [aria-selected="true"]'));
  if (main) return main;
  return (onScreen.length ? onScreen : all).sort((a, b) => { const ra = a.getBoundingClientRect(); const rb = b.getBoundingClientRect(); return ra.top - rb.top || ra.left - rb.left; })[0];
}

// ---------- Centrage & défilement GPU ----------
let holdX = false;
type Mover = (box: Element, axis: 'left' | 'top', v: number) => void;

function tvRailAnchorTarget(el: Element, p: HTMLElement): { target: number; whole: boolean } {
  const curX = Number(p.dataset.railX) || 0;
  const viewW = p.parentElement?.clientWidth || p.clientWidth || innerWidth;
  // + marge intérieure de fin (glide.ts) : sans elle, la dernière carte finissait collée au bord, anneau coupé.
  const max = Math.max(0, p.scrollWidth + (Number(p.dataset.railPadEnd) || 0) - viewW);
  const slot = slotOf(el, p);
  if (slot && slot.offsetWidth > 0) {
    const first = p.firstElementChild as HTMLElement | null;
    const pad = first ? first.offsetLeft : 0;
    // Carte agrandie au focus depuis son centre (TV : scale 1.08, motion.css) : 4 % de sa largeur dépasse à gauche ;
    // l'ancrage laisse cette place, sinon la rangée rognait l'anneau de focus (règle visuelle « anneau rogné »).
    const grow = Math.ceil(slot.offsetWidth * 0.04);
    const start = Math.max(0, slot.offsetLeft - pad - grow);
    const whole = start >= curX - 1 && start + slot.offsetWidth <= curX + viewW + 1;
    return { target: Math.min(max, start), whole };
  }
  const r = el.getBoundingClientRect();
  const pr = p.getBoundingClientRect();
  const rel = r.left - pr.left - p.clientLeft;
  const whole = rel >= -1 && rel + r.width <= viewW + 1;
  return { target: Math.max(0, Math.min(max, curX + rel)), whole };
}

function centerIn(el: Element, p: HTMLElement, move: Mover): void {
  if (isTv() && p.matches(TV_GPU_RAIL)) {
    const { target, whole } = tvRailAnchorTarget(el, p);
    if (!(holdX && whole)) move(p, 'left', target);
    return;
  }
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
  const move: Mover = (box, axis, v) => {
    if (behavior === 'smooth') glideTo(box, axis, v);
    else if (axis === 'top') box.scrollTop = v;
    else box.scrollLeft = v;
  };
  if (isTv() && el.closest(FAST_CONTENT)) {
    const fastRow = el.closest<HTMLElement>(FAST_ROW);
    if (fastRow) centerIn(el, fastRow, move);
  } else {
    for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) centerIn(el, p, move);
  }
  const page = document.scrollingElement ?? document.documentElement;
  if (pinned(el) || el.closest('.tp-row')) return;
  const r = el.getBoundingClientRect();
  const top = pageScroll({ scroll: page.scrollTop, start: r.top, size: r.height, view: innerHeight, max: page.scrollHeight - innerHeight, inset: topInset() });
  if (Math.abs(top - page.scrollTop) > 1) move(page, 'top', top);
}

const shown = (el: Element): boolean => { const r = el.getBoundingClientRect(); return r.width > 0 || r.height > 0; };

function applyFocus(target: HTMLElement): void {
  moving = true;
  try {
    target.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
  } finally {
    moving = false;
  }
  rememberInRow(target);
  revealCentered(target);
}

/** Donne le focus au bouton principal de l'écran ; vrai si un élément l'a reçu. */
export function focusFirstOnScreen(auto = false): boolean {
  return withMoveCaches(() => {
    const all = candidates();
    const target = replacementOf(all) ?? firstOnScreen(all, auto);
    if (!target) return false;
    applyFocus(target);
    return true;
  });
}

function resolveFastMove(cur: HTMLElement, dir: Dir): HTMLElement | null | undefined {
  if (dir === 'left' || dir === 'right') {
    const fastRow = cur.closest<HTMLElement>(FAST_ROW);
    return fastRow ? fastRowStep(cur, fastRow, dir) : undefined;
  }
  return fastSectionStep(cur, dir);
}

/** Déplace le focus ; vrai si un élément l'a reçu. */
export function spatialMove(dir: Dir): boolean {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body && active.isConnected) {
    const fast = resolveFastMove(active, dir);
    if (fast === null) return false;
    if (fast) {
      holdX = dir === 'up' || dir === 'down';
      try { applyFocus(fast); } finally { holdX = false; }
      return true;
    }
  }
  return withMoveCaches(() => {
    const all = candidates();
    if (!all.length) return false;
    const held = active instanceof HTMLElement && active !== document.body && active.isConnected && shown(active);
    const cur = held && (all.includes(active) || !pinned(active)) ? active : null;
    const target = cur ? nextFrom(cur, all, dir) : replacementOf(all) ?? firstOnScreen(all);
    if (!target) return false;
    holdX = !!cur && (dir === 'up' || dir === 'down');
    try { applyFocus(target); } finally { holdX = false; }
    return true;
  });
}
