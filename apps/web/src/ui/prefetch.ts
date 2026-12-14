/* Zéro écran blanc : ce que l'utilisateur va probablement ouvrir est chargé avant le clic.
 *
 *  - Affiche survolée (souris stable 180 ms), touchée (dès l'appui) ou sélectionnée au clavier / à la télécommande (350 ms) :
 *    la fiche complète (TMDB + fiche serveur, même cache que showFiche) part tout de suite, l'image de fond de la fiche est
 *    téléchargée et sa teinte calculée (ui/tint.js). Au clic, la fiche s'affiche d'un coup, sans squelette la plupart du temps.
 *  - Lien vers une page chargée à la demande (Réglages, Recherche, Découvrir…) survolé ou sélectionné : son module est
 *    téléchargé, la page s'ouvre sans attente.
 *
 * Chargé avec ui/motion.js, hors du premier chargement. Rien n'est préchargé en économie de données (navigator.connection)
 * ni pour un passage rapide de la souris : un survol de rangée ne coûte rien. */

import { detailEl } from './dom';
import { fetchFull } from './ficheModel';
import { isFastScrolling } from './focusSettle';
import { state } from './state';
import { warmTint } from './tint';

const HOVER_MS = 180;
const FOCUS_MS = 350;
/** Au plus tant de fiches préchargées par minute : une rangée parcourue à la télécommande ne vide pas le quota TMDB. */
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

/** Clé du titre visé par un élément : tuile, bouton « Plus d'infos », affiche d'une rangée. */
function keyOf(target: EventTarget | null) {
  if (!(target instanceof Element)) return '';
  const el = target.closest('[data-tile], [data-open], [data-info]');
  if (!el || el.closest('.ctxmenu')) return '';
  const ds = (el as HTMLElement).dataset;
  const k = ds.tile || ds.open || ds.info || '';
  return /^(movie|tv):/.test(k) ? k : '';
}

/** Précharge la fiche d'un titre (une fois par session et par titre). */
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
  // Image affichée par le squelette de la fiche (ficheHeroShell) : déjà en cache au moment du clic.
  if (it.backdrop) {
    const img = new Image();
    img.decoding = 'async';
    img.src = it.backdrop;
  }
  // Box Android TV (data-tv-lite) : pas d'extraction de teinte sur canvas pendant le préchargement.
  if (document.documentElement.dataset.tvLite !== '1') warmTint(key);
}

/* Pages chargées à la demande : mêmes modules que router.js (Vite partage le morceau, rien n'est téléchargé deux fois). */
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

/** Télécharge le module de la page visée par un lien (#/…), une fois. */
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
    if (isFastScrolling()) return;
    if (key) warmTitle(key); else warmRoute(hash);
  }, ms);
}
function cancel() {
  clearTimeout(timer);
  timer = 0;
  armedFor = null;
}

document.addEventListener('pointerover', (e) => { if (e.pointerType === 'mouse') arm(e.target, HOVER_MS); }, { passive: true });
// Toucher : l'appui précède le clic d'environ 100 ms, la fiche part dès maintenant (un défilement l'aura préchargée pour rien, une fois).
document.addEventListener('pointerdown', (e) => {
  const key = keyOf(e.target);
  if (key) warmTitle(key); else warmRoute(hashOf(e.target));
}, { passive: true, capture: true });
document.addEventListener('focusin', (e) => arm(e.target, FOCUS_MS));

/* Fiche complète : son fond en pleine résolution remplace celui du squelette (déjà en cache, préchargé ci-dessus). Tant
   qu'il n'est pas arrivé, l'image du squelette reste en fond du conteneur : jamais de fond vide entre les deux. */
function keepSkeletonArt() {
  const bg = root.querySelector<HTMLElement>('.fiche[data-key] .f-bg:not([data-fb-art])');
  if (!bg) return;
  bg.dataset.fbArt = '1';
  const img = bg.querySelector('img');
  const it = state.byKey.get(state.ficheKey);
  if (!img || (img.complete && img.naturalWidth > 0) || !it || !it.backdrop || img.src === it.backdrop) return;
  bg.style.background = '#0c0b11 url("' + it.backdrop.replace(/"/g, '%22') + '") center 20% / cover no-repeat';
}
if (typeof MutationObserver === 'function' && detailEl) new MutationObserver(keepSkeletonArt).observe(root, { childList: true });
