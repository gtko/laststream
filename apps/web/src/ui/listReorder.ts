/*
 * Tri à la main des affiches d'une grille (« Ma liste ») :
 * - souris : glisser-déposer une affiche ;
 * - doigt / stylet : appui long, puis glisser (relâcher sans bouger ouvre le menu de l'affiche, comme avant) ;
 * - télécommande / clavier : rester appuyé sur OK (Entrée) soulève l'affiche, les flèches la déplacent, OK la pose,
 *   Retour (Échap) annule. Un appui court sur OK ouvre la fiche, comme avant.
 * Les voisines glissent à leur nouvelle place (animation FLIP). Chaque case est un enfant direct de la grille qui contient
 * une affiche `[data-tile]`.
 */
import { cancelLongPress, ctxTarget, openCtx } from './ctxmenu.js';
import { state } from './state.js';
import { t as tr } from '../i18n';

export const HOLD_TOUCH_MS = 350;
export const HOLD_KEY_MS = 450;
const MOUSE_SLOP = 6;
const TOUCH_SLOP = 10;
const EDGE = 80;
const FLIP_MS = 180;
const BACK_KEYCODE = 461; // Retour de la télécommande LG

type Kind = 'mouse' | 'touch' | 'hold' | 'key';
type Timer = ReturnType<typeof setTimeout> | undefined;

interface Gesture {
  cell: HTMLElement;
  kind: Kind;
  startKeys: string[];
  x: number;
  y: number;
  sx: number;
  sy: number;
  dragging: boolean;
  lifted: boolean;
  timer: Timer;
  tx: number;
  ty: number;
  ox: number;
  oy: number;
}

export type DropHandler = (keys: string[], movedKey: string) => void;

const tileIn = (cell: Element): HTMLElement | null =>
  cell.matches('[data-tile]') ? (cell as HTMLElement) : cell.querySelector<HTMLElement>('[data-tile]');

const keyOf = (cell: Element): string => tileIn(cell)?.dataset.tile ?? '';

/** Cases de la grille (une par affiche), dans l'ordre affiché. */
export const cellsOf = (grid: HTMLElement): HTMLElement[] =>
  Array.from(grid.children).filter((c): c is HTMLElement => c instanceof HTMLElement && keyOf(c) !== '');

export const keysOf = (grid: HTMLElement): string[] => cellsOf(grid).map(keyOf);

/** Nombre de colonnes : cases alignées sur la première ligne. */
export function columnsOf(cells: HTMLElement[]): number {
  const first = cells[0];
  if (!first) return 1;
  const n = cells.findIndex((c) => c.offsetTop !== first.offsetTop);
  return n < 0 ? cells.length : Math.max(1, n);
}

const ARROW_STEP: Record<string, (cols: number) => number> = {
  ArrowLeft: () => -1,
  ArrowRight: () => 1,
  ArrowUp: (cols) => -cols,
  ArrowDown: (cols) => cols,
};

/** Case visée par une flèche quand l'affiche est soulevée : ±1 à l'horizontale, ± une ligne à la verticale. */
export function arrowTarget(index: number, count: number, cols: number, key: string): number {
  const step = ARROW_STEP[key];
  if (!step) return -1;
  const to = index + step(cols);
  return to < 0 || to >= count ? -1 : to;
}

/** Place d'une case dans la mise en page, sans le décalage d'une animation en cours (sinon la voisine qui glisse encore
 * sous le pointeur serait reprise pour cible et l'affiche ferait des allers-retours). */
function layoutRect(c: HTMLElement): { left: number; top: number; right: number; bottom: number } {
  const r = c.getBoundingClientRect();
  const t = getComputedStyle(c).transform;
  let dx = 0;
  let dy = 0;
  if (t && t !== 'none' && typeof DOMMatrixReadOnly === 'function') {
    const m = new DOMMatrixReadOnly(t);
    dx = m.e;
    dy = m.f;
  }
  return { left: r.left - dx, top: r.top - dy, right: r.right - dx, bottom: r.bottom - dy };
}

/** Retire la transition posée pour l'animation (le zoom au survol des cartes garde la sienne). */
function settle(c: HTMLElement): void {
  setTimeout(() => { if (!c.classList.contains('is-dragging')) c.style.transition = ''; }, FLIP_MS + 30);
}

/** Anime une case de son ancienne place vers la nouvelle. */
function flip(c: HTMLElement, from: DOMRect): void {
  const to = c.getBoundingClientRect();
  const dx = from.left - to.left;
  const dy = from.top - to.top;
  if (!dx && !dy) return;
  c.style.transition = 'none';
  c.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
  void c.offsetWidth;
  c.style.transition = 'transform ' + FLIP_MS + 'ms ease';
  c.style.transform = '';
  settle(c);
}

/** Place la case `cell` à l'indice `to` parmi les cases, en animant les voisines. */
function moveCell(grid: HTMLElement, cell: HTMLElement, to: number): boolean {
  const cells = cellsOf(grid);
  const from = cells.indexOf(cell);
  const target = cells[to];
  if (from < 0 || to === from || !target) return false;
  const before = new Map(cells.map((c) => [c, c.getBoundingClientRect()] as const));
  grid.insertBefore(cell, to > from ? target.nextSibling : target);
  for (const [c, r] of before) if (!c.classList.contains('is-dragging')) flip(c, r);
  return true;
}

function liveRegion(grid: HTMLElement): HTMLElement {
  const host = grid.parentElement;
  let live = host ? host.querySelector<HTMLElement>('.lib-reorder-live') : null;
  if (!live) {
    live = document.createElement('p');
    live.className = 'lib-reorder-live sr-only';
    live.setAttribute('aria-live', 'polite');
    grid.insertAdjacentElement('beforebegin', live);
  }
  return live;
}

function say(grid: HTMLElement, text: string): void {
  liveRegion(grid).textContent = text;
}

const positionOf = (grid: HTMLElement, cell: HTMLElement): { n: number; total: number } => {
  const cells = cellsOf(grid);
  return { n: cells.indexOf(cell) + 1, total: cells.length };
};

function focusTile(cell: HTMLElement): void {
  const tile = tileIn(cell);
  if (!tile) return;
  tile.focus({ preventScroll: true });
  tile.scrollIntoView({ block: 'nearest' });
}

function suppressClick(): void {
  state.suppressClick = true;
  setTimeout(() => { state.suppressClick = false; }, 400);
}

function vibrate(): void {
  try { navigator.vibrate?.(12); } catch { /* sans vibreur */ }
}

const isBack = (e: KeyboardEvent): boolean => e.key === 'Escape' || e.key === 'Backspace' || e.keyCode === BACK_KEYCODE;

/** Un geste de tri sur une grille : soulever, suivre le pointeur ou les flèches, poser ou annuler. */
class Reorder {
  private g: Gesture | null = null;
  private raf = 0;

  constructor(private readonly grid: HTMLElement, private readonly onDrop: DropHandler) {}

  private gesture(cell: HTMLElement, kind: Kind, x = 0, y = 0): Gesture {
    return { cell, kind, startKeys: keysOf(this.grid), x, y, sx: x, sy: y, dragging: false, lifted: false, timer: undefined, tx: 0, ty: 0, ox: 0, oy: 0 };
  }

  private setLifted(cell: HTMLElement, on: boolean): void {
    cell.classList.toggle('is-lifted', on);
    this.grid.classList.toggle('is-reordering', on);
    state.reordering = on;
  }

  private lift(cell: HTMLElement): void {
    this.setLifted(cell, true);
    vibrate();
  }

  // ---- Souris et doigt ----

  pointerDown(e: PointerEvent): void {
    const el = e.target;
    if (this.g || !(el instanceof Element) || el.closest('button, a, input, .t-more')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const cell = cellsOf(this.grid).find((c) => c.contains(el));
    if (!cell) return;
    const g = this.gesture(cell, e.pointerType === 'mouse' ? 'mouse' : 'touch', e.clientX, e.clientY);
    this.g = g;
    if (g.kind === 'touch') g.timer = setTimeout(() => this.touchHold(g), HOLD_TOUCH_MS);
  }

  /** Appui long au doigt : l'affiche se soulève ; le menu de l'affiche attendra le relâcher. */
  private touchHold(g: Gesture): void {
    if (this.g !== g) return;
    cancelLongPress();
    g.lifted = true;
    this.lift(g.cell);
  }

  pointerMove(e: PointerEvent): void {
    const g = this.g;
    if (!g || g.kind === 'key' || g.kind === 'hold') return;
    g.x = e.clientX;
    g.y = e.clientY;
    if (g.dragging) this.follow(g);
    else if (!this.maybeStart(g)) return;
    e.preventDefault();
    if (!this.raf) this.raf = requestAnimationFrame(() => this.edgeScroll());
  }

  /** Avant le glisser : la souris démarre au-delà du seuil ; le doigt aussi s'il est soulevé, sinon c'est un défilement. */
  private maybeStart(g: Gesture): boolean {
    const far = Math.hypot(g.x - g.sx, g.y - g.sy) > (g.kind === 'mouse' ? MOUSE_SLOP : TOUCH_SLOP);
    if (!far) return false;
    if (g.kind === 'mouse' || g.lifted) {
      this.startDrag(g);
      return true;
    }
    clearTimeout(g.timer);
    this.g = null;
    return false;
  }

  private startDrag(g: Gesture): void {
    const r = g.cell.getBoundingClientRect();
    g.dragging = true;
    g.ox = g.sx - r.left;
    g.oy = g.sy - r.top;
    this.lift(g.cell);
    g.cell.classList.add('is-dragging');
    this.follow(g);
  }

  /** Suit le pointeur : l'affiche soulevée colle au doigt, et prend la place de la case survolée. */
  private follow(g: Gesture): void {
    const over = cellsOf(this.grid).find((c) => {
      if (c === g.cell) return false;
      const r = layoutRect(c);
      return g.x >= r.left && g.x <= r.right && g.y >= r.top && g.y <= r.bottom;
    });
    if (over) moveCell(this.grid, g.cell, cellsOf(this.grid).indexOf(over));
    const r = g.cell.getBoundingClientRect();
    g.tx = g.x - g.ox - (r.left - g.tx);
    g.ty = g.y - g.oy - (r.top - g.ty);
    g.cell.style.transform = 'translate(' + g.tx + 'px,' + g.ty + 'px) scale(1.06)';
  }

  /** Défilement près des bords de l'écran pendant le glisser. */
  private edgeScroll(): void {
    this.raf = 0;
    const g = this.g;
    if (!g || !g.dragging) return;
    const h = window.innerHeight;
    const dy = g.y < EDGE ? -Math.ceil((EDGE - g.y) / 6) : g.y > h - EDGE ? Math.ceil((g.y - (h - EDGE)) / 6) : 0;
    if (!dy) return;
    window.scrollBy(0, dy);
    this.follow(g);
    this.raf = requestAnimationFrame(() => this.edgeScroll());
  }

  release(e: PointerEvent): void {
    const g = this.g;
    if (!g || g.kind === 'key' || g.kind === 'hold') return;
    if (g.dragging) {
      suppressClick();
      this.finish(false);
      return;
    }
    clearTimeout(g.timer);
    this.g = null;
    if (g.lifted) this.menuAfterHold(g.cell, e);
  }

  /** Appui long sans glisser : le menu de l'affiche, comme partout ailleurs. */
  private menuAfterHold(cell: HTMLElement, e: PointerEvent): void {
    this.setLifted(cell, false);
    suppressClick();
    if (e.type !== 'pointerup') return;
    const t = ctxTarget(tileIn(cell));
    if (t) openCtx(t, e.clientX, e.clientY);
  }

  /** Doigt posé sur une affiche soulevée : la page ne défile pas, et le menu natif de l'appui long est ignoré. */
  holding(): boolean {
    const g = this.g;
    return !!g && g.kind === 'touch' && (g.lifted || g.dragging);
  }

  // ---- Télécommande et clavier ----

  keyDown(e: KeyboardEvent): void {
    if (this.g && this.g.kind === 'key') this.keyWhileLifted(e, this.g);
    else this.keyStart(e);
  }

  /** OK : un appui court ouvre la fiche (au relâcher), un appui maintenu soulève l'affiche. */
  private keyStart(e: KeyboardEvent): void {
    const el = e.target;
    if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.altKey || !(el instanceof Element) || !el.matches('[data-tile]')) return;
    const cell = cellsOf(this.grid).find((c) => c.contains(el));
    if (!cell) return;
    e.preventDefault();
    if (e.repeat || this.g) return;
    const g = this.gesture(cell, 'hold');
    this.g = g;
    g.timer = setTimeout(() => this.keyHold(g), HOLD_KEY_MS);
  }

  private keyHold(g: Gesture): void {
    if (this.g !== g) return;
    this.g = this.gesture(g.cell, 'key');
    this.lift(g.cell);
    say(this.grid, tr('Affiche soulevée. Flèches pour la déplacer, OK pour la poser, Retour pour annuler.'));
  }

  private keyWhileLifted(e: KeyboardEvent, g: Gesture): void {
    if (e.key === 'Tab') { this.finish(false); return; }
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Enter' || e.key === ' ') {
      if (e.repeat) return; // OK encore enfoncé depuis la prise
      this.finish(false);
      focusTile(g.cell);
      say(this.grid, tr('Affiche posée en position {n} sur {total}', positionOf(this.grid, g.cell)));
    } else if (isBack(e)) {
      this.finish(true);
      focusTile(g.cell);
    } else this.keyMove(e.key, g);
  }

  private keyMove(key: string, g: Gesture): void {
    const cells = cellsOf(this.grid);
    const to = arrowTarget(cells.indexOf(g.cell), cells.length, columnsOf(cells), key);
    if (to < 0 || !moveCell(this.grid, g.cell, to)) return;
    focusTile(g.cell);
    say(this.grid, tr('Position {n} sur {total}', positionOf(this.grid, g.cell)));
  }

  keyUp(e: KeyboardEvent): void {
    const g = this.g;
    if (e.key !== 'Enter' || !g || g.kind !== 'hold') return;
    clearTimeout(g.timer);
    this.g = null;
    tileIn(g.cell)?.click();
  }

  // ---- Fin du geste ----

  /** Pose (ou remet en place si `cancel`) l'affiche ; prévient `onDrop` si l'ordre a changé. */
  finish(cancel: boolean): void {
    const g = this.g;
    if (!g) return;
    clearTimeout(g.timer);
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.g = null;
    this.setLifted(g.cell, false);
    if (!g.dragging && g.kind !== 'key') return;
    if (cancel) this.restore(g.startKeys);
    g.cell.classList.remove('is-dragging');
    g.cell.style.transition = 'transform ' + FLIP_MS + 'ms ease';
    g.cell.style.transform = '';
    settle(g.cell);
    const keys = keysOf(this.grid);
    if (!cancel && keys.join(',') !== g.startKeys.join(',')) this.onDrop(keys, keyOf(g.cell));
  }

  /** Remet les cases dans l'ordre d'avant le geste ; le reste (message de fin) repasse dessous. */
  private restore(keys: string[]): void {
    const byKey = new Map(cellsOf(this.grid).map((c) => [keyOf(c), c] as const));
    for (const k of keys) {
      const c = byKey.get(k);
      if (c) this.grid.appendChild(c);
    }
    for (const c of Array.from(this.grid.children)) if (!keyOf(c)) this.grid.appendChild(c);
  }
}

/**
 * Active le tri à la main sur `grid`. `onDrop(keys, movedKey)` reçoit les clés dans le nouvel ordre affiché, seulement si
 * l'ordre a changé. Renvoie la fonction qui désactive le tri.
 */
export function enableReorder(grid: HTMLElement, onDrop: DropHandler): () => void {
  const r = new Reorder(grid, onDrop);
  // OK maintenu y soulève une affiche : ui/tvHold.ts (menu) et la légende des touches s'en écartent.
  grid.dataset.reorder = '1';
  const ac = new AbortController();
  const signal = ac.signal;
  grid.addEventListener('pointerdown', (e) => r.pointerDown(e), { signal });
  document.addEventListener('pointermove', (e) => r.pointerMove(e), { signal });
  document.addEventListener('pointerup', (e) => r.release(e), { signal });
  document.addEventListener('pointercancel', (e) => r.release(e), { signal });
  grid.addEventListener('touchmove', (e) => { if (r.holding()) e.preventDefault(); }, { signal, passive: false });
  grid.addEventListener('contextmenu', (e) => { if (r.holding()) { e.preventDefault(); e.stopPropagation(); } }, { signal });
  grid.addEventListener('dragstart', (e) => e.preventDefault(), { signal });
  grid.addEventListener('keydown', (e) => r.keyDown(e), { signal });
  grid.addEventListener('keyup', (e) => r.keyUp(e), { signal });
  return () => {
    r.finish(true);
    ac.abort();
    delete grid.dataset.reorder;
  };
}
