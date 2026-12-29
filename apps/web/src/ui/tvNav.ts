/* Navigation à la télécommande en mode TV (<html data-device="tv">) : une seule règle sur toutes les pages.
 * - Coalescence sur requestAnimationFrame : le premier pas part aussitôt, les appuis en rafale sont regroupés à 1 pas / image.
 * - Écartement des voisines (±4 cartes visibles via .is-shift-l / .is-shift-r, remplace :has(~) sur TV).
 * - Garde contre le double rememberInRow / revealCentered quand spatialMove déplace le focus.
 * - MutationObserver ciblé sur #app et #detail (plus sur document.body entier). */
import { isPlayerFull } from '../player/sessionLoader';
import { focusFirstOnScreen, isSpatialMoving, rememberInRow, revealCentered, spatialMove, topLayer, type Dir } from '../remote/spatial';
import { markUserKeyActivity } from './focusSettle';
import { startTvHold } from './tvHold';
import { glideTo } from '../remote/glide';
import { mountTvRail, openTvRail } from './tvRail';
import '../styles/downloads-tv.css';

const DIRS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
/** Touche maintenue : un pas toutes les 110 ms au plus, pour que le défilement doux suive au lieu de s'emballer. */
const REPEAT_MS = 110;
/** Rangées dont les ±4 voisines s'écartent au focus en mode TV (sans :has(~)). */
const SHIFT_ROW = '.row, .f-posters, .wk-track';
const SHIFT_RADIUS = 4;

const isTv = (): boolean => document.documentElement.dataset.device === 'tv';

/** Champ où les flèches servent au texte ou au choix. */
function keepsArrows(t: EventTarget | null, dir: Dir): boolean {
  if (!(t instanceof Element)) return false;
  if (t.matches('select, textarea, [contenteditable="true"]')) return true;
  if (t.matches('[role="slider"]:not([aria-orientation="vertical"]), input[type="range"]')) return dir === 'left' || dir === 'right';
  if (!(t instanceof HTMLInputElement) || (dir !== 'left' && dir !== 'right')) return false;
  let at: number | null = null;
  try { at = t.selectionStart; } catch { at = null; }
  if (at === null || t.selectionEnd !== at) return at !== null;
  return dir === 'left' ? at > 0 : at < t.value.length;
}

let lastMove = 0;
let frameBusy = false;
let queuedDir: Dir | null = null;

const playerShown = (): boolean => isPlayerFull() || !(document.getElementById('player')?.hidden ?? true);

// ---------- Écartement O(1) des ±4 voisines de la carte focalisée ----------
let shifted: HTMLElement[] = [];

export function clearSiblingShift(): void {
  for (const el of shifted) el.classList.remove('is-shift-l', 'is-shift-r');
  shifted = [];
}

/** Pose .is-shift-l / .is-shift-r sur au plus 4 voisines de chaque côté dans la rangée de `target`. */
export function updateSiblingShift(target: Element | null): void {
  clearSiblingShift();
  if (!isTv() || !(target instanceof HTMLElement)) return;
  const row = target.closest(SHIFT_ROW);
  if (!row) return;
  let slot: Element | null = target;
  while (slot && slot.parentElement !== row) slot = slot.parentElement;
  if (!slot) return;
  let prev = slot.previousElementSibling;
  for (let i = 0; prev && i < SHIFT_RADIUS; i++, prev = prev.previousElementSibling) {
    if (prev instanceof HTMLElement) { prev.classList.add('is-shift-l'); shifted.push(prev); }
  }
  let next = slot.nextElementSibling;
  for (let i = 0; next && i < SHIFT_RADIUS; i++, next = next.nextElementSibling) {
    if (next instanceof HTMLElement) { next.classList.add('is-shift-r'); shifted.push(next); }
  }
}

let refocusQueued = false;
export function keepFocus(): void {
  if (refocusQueued) return;
  refocusQueued = true;
  requestAnimationFrame(() => {
    refocusQueued = false;
    const a = document.activeElement;
    const lost = !a || a === document.body || (a instanceof HTMLElement && isTitle(a));
    if (isTv() && lost && !playerShown()) focusFirstOnScreen(true);
  });
}

function leftToPage(e: KeyboardEvent, dir: Dir): boolean {
  if (!isTv() || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || keepsArrows(e.target, dir)) return true;
  return playerShown();
}

function tooSoon(e: KeyboardEvent): boolean {
  const now = performance.now();
  if (e.repeat && now - lastMove < REPEAT_MS) return true;
  lastMove = now;
  return false;
}

function backToFocus(dir: Dir): boolean {
  const a = document.activeElement;
  if (!(a instanceof HTMLElement) || a === document.body || (dir !== 'up' && dir !== 'down')) return false;
  const r = a.getBoundingClientRect();
  if (!r.height || !(dir === 'up' ? r.bottom < 60 : r.top > innerHeight)) return false;
  revealCentered(a);
  return true;
}

function runArrowMove(dir: Dir): void {
  if (backToFocus(dir)) return;
  if (spatialMove(dir)) return;
  if (dir === 'left') { if (!topLayer()) openTvRail(); return; }
  if (dir !== 'up' && dir !== 'down') return;
  const page = document.scrollingElement ?? document.documentElement;
  glideTo(page, 'top', page.scrollTop + (dir === 'down' ? 1 : -1) * Math.round(innerHeight * 0.4));
}

function armFrameGate(): void {
  frameBusy = true;
  requestAnimationFrame(() => {
    frameBusy = false;
    if (!queuedDir) return;
    const d = queuedDir;
    queuedDir = null;
    armFrameGate();
    runArrowMove(d);
  });
}

/** Flèche non prise par la page : déplacement spatial coalescé par image. Exporté pour les tests. */
export function onTvArrow(e: KeyboardEvent): void {
  const dir = DIRS[e.key];
  if (!dir || leftToPage(e, dir)) return;
  e.preventDefault();
  markUserKeyActivity();
  if (tooSoon(e)) return;
  // Touche en rafale avant la peinture de l'image en cours : coalescée sur la prochaine image (1 pas / image).
  if (frameBusy && e.repeat) { queuedDir = dir; return; }
  armFrameGate();
  runArrowMove(dir);
}

/** Tout focus donné par une vue : écartement des voisines, puis centrage si spatialMove ne l'a pas déjà fait. */
function onFocusIn(e: FocusEvent): void {
  if (!isTv() || !(e.target instanceof HTMLElement) || e.target === document.body || e.target.closest('#tv-rail')) {
    clearSiblingShift();
    return;
  }
  updateSiblingShift(e.target);
  if (!isSpatialMoving()) {
    rememberInRow(e.target);
    revealCentered(e.target);
  }
  const h = e.target;
  if (isTitle(h)) leaveTitle(h);
}

const isTitle = (h: HTMLElement): boolean => h.tabIndex < 0 && h.matches('h1, h2, h3, [role="heading"]');

function leaveTitle(h: HTMLElement): void {
  requestAnimationFrame(() => {
    if (document.activeElement === h && !focusFirstOnScreen(true)) h.blur();
  });
}

function patchFocus(): void {
  const proto = HTMLElement.prototype;
  const native = proto.focus;
  proto.focus = function tvFocus(this: HTMLElement, options?: FocusOptions): void {
    native.call(this, isTv() ? { ...options, preventScroll: true } : options);
  };
}

function observeRoots(): void {
  const onMut = () => {
    const a = document.activeElement;
    if (!a || a === document.body || !a.isConnected || (a instanceof HTMLElement && isTitle(a))) keepFocus();
  };
  const mo = new MutationObserver(onMut);
  const targets = [document.getElementById('app'), document.getElementById('detail')].filter((n): n is HTMLElement => !!n);
  if (targets.length) targets.forEach((n) => mo.observe(n, { childList: true, subtree: true }));
  else mo.observe(document.body, { childList: true, subtree: true });
}

let started = false;
let railOn = false;

export function startTvNav(rail = true): void {
  if (rail && !railOn) {
    railOn = true;
    mountTvRail();
  }
  if (started) return;
  started = true;
  patchFocus();
  window.addEventListener('keydown', onTvArrow);
  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('focusout', (e) => { if (!e.relatedTarget) clearSiblingShift(); });
  startTvHold();
  void import('./tvInput').then((m) => m.startTvInput(), () => {});
  const a = document.activeElement;
  if (isTv() && a instanceof HTMLElement && isTitle(a)) leaveTitle(a);
  observeRoots();
  keepFocus();
  void import('./tvPeek').then((m) => m.startTvPeek(), () => {});
  void import('./keyLegend').then((m) => m.startKeyLegend('tv'), () => {});
}
