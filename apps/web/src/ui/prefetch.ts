import { detailEl } from './dom';
import { fetchFull } from './ficheModel';
import { isFastScrolling } from './focusSettle';
import { isLite } from './perf';
import { state } from './state';
import { warmTint } from './tint';

const HOVER_MS = 180;
const FOCUS_MS = 350;
const MAX_PER_MIN = 24;

const warmed = new Set<string>();
const root = detailEl as HTMLElement;
let budget = { at: 0, n: 0 };
let timer = 0;
let armedFor: string | null = null;

const saveData = () => {
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !!(c && (c.saveData || /2g/.test(c.effectiveType || '')));
};

function keyOf(target: EventTarget | null) {
  if (!(target instanceof Element)) return '';
  const el = target.closest('[data-tile], [data-open], [data-info]');
  if (!el || el.closest('.ctxmenu')) return '';
  const ds = (el as HTMLElement).dataset;
  const k = ds.tile || ds.open || ds.info || '';
  return /^(movie|tv):/.test(k) ? k : '';
}

function warmTitle(key: string) {
  if (!key || warmed.has(key) || saveData()) return;
  const it = state.byKey.get(key);
  if (!it) return;
  const now = Date.now();
  if (now - budget.at > 60000) budget = { at: now, n: 0 };
  if (budget.n >= MAX_PER_MIN) return;
  budget.n++;
  warmed.add(key);
  fetchFull(it.type, it.id, { server: true }).catch(() => { warmed.delete(key); });
  if (it.backdrop) {
    const img = new Image();
    img.decoding = 'async';
    img.src = it.backdrop;
  }
  if (document.documentElement.dataset.tvLite !== '1') warmTint(key);
}

const ROUTES: [RegExp, () => Promise<unknown>][] = [
  [/^#\/settings$/, () => import('./settings')],
  [/^#\/search$/, () => import('./search')],
  [/^#\/discover$/, () => import('./discover')],
  [/^#\/stats$/, () => import('./stats')],
  [/^#\/ensemble/, () => import('./ensemble')],
  [/^#\/forum/, () => import('./forum')],
  [/^#\/downloads$/, () => import('./downloads')],
  [/^#\/(films|series|documentaires)$/, () => import('./hubs')],
  [/^#\/person\//, () => import('./person')],
];
const warmedRoutes = new Set<string>();

function warmRoute(hash: string) {
  if (!hash || warmedRoutes.has(hash) || saveData()) return;
  const hit = ROUTES.find(([re]) => re.test(hash));
  if (!hit) return;
  warmedRoutes.add(hash);
  hit[1]().catch(() => { warmedRoutes.delete(hash); });
}

const hashOf = (target: EventTarget | null) => {
  const a = target instanceof Element ? target.closest('a[href^="#/"]') : null;
  return a ? a.getAttribute('href') || '' : '';
};

function arm(target: EventTarget | null, ms: number) {
  const key = keyOf(target);
  const hash = key ? '' : hashOf(target);
  const id = key || hash;
  if (!id) { cancel(); return; }
  if (armedFor === id) return;
  cancel();
  armedFor = id;
  timer = window.setTimeout(() => {
    timer = 0;
    armedFor = null;
    if (isFastScrolling() || isLite()) return;
    if (key) warmTitle(key); else warmRoute(hash);
  }, ms);
}
function cancel() {
  clearTimeout(timer);
  timer = 0;
  armedFor = null;
}

document.addEventListener('pointerover', (e) => { if (e.pointerType === 'mouse') arm(e.target, HOVER_MS); }, { passive: true });
document.addEventListener('pointerdown', (e) => {
  const key = keyOf(e.target);
  if (key) warmTitle(key); else warmRoute(hashOf(e.target));
}, { passive: true, capture: true });
document.addEventListener('focusin', (e) => arm(e.target, FOCUS_MS));

function keepSkeletonArt() {
  const bg = root.querySelector<HTMLElement>('.fiche[data-key] .f-bg:not([data-fb-art])');
  if (!bg) return;
  bg.dataset.fbArt = '1';
  const img = bg.querySelector('img');
  const it = state.byKey.get(state.ficheKey);
  if (!img || (img.complete && img.naturalWidth > 0) || !it || !it.backdrop || img.src === it.backdrop) return;
  bg.style.background = '#0b0b0c url("' + it.backdrop.replace(/"/g, '%22') + '") center 20% / cover no-repeat';
}
if (typeof MutationObserver === 'function' && detailEl) new MutationObserver(keepSkeletonArt).observe(root, { childList: true });
