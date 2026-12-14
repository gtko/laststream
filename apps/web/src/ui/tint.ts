/* Couleurs qui suivent le film : le fond de l'interface prend la teinte dominante du fanart du titre affiché (fiche ouverte,
 * diapositive courante de l'accueil), comme sur Apple TV.
 *
 * La teinte est tirée d'une miniature de 92 px de large (quelques Ko, TMDB l'envoie avec CORS), réduite à 24 × 14 points
 * sur un canevas : la moyenne pondérée par la saturation donne la couleur « vive » de l'image, pas le gris moyen. On en
 * tire deux couleurs :
 *  - --bg : fond de page très sombre légèrement teinté (8 % de luminosité), qui remplace le noir violacé par défaut ;
 *  - --ls-glow : halo coloré translucide, posé sur les dégradés de la fiche et du haut de l'accueil.
 * Les variables sont déclarées comme couleurs (@property, styles/tint.css) : le passage d'une teinte à l'autre est une
 * transition douce de 0,9 s. Image hors TMDB (serveur Plex, Jellyfin…) ou sans CORS : rien ne change.
 *
 * Chargé avec ui/motion.js, hors du premier chargement. Le calcul se fait au survol (ui/prefetch.js) : à l'ouverture de
 * la fiche, la couleur est souvent déjà là. */

import '../styles/tint.css';
import { isTvLite } from './constants';
import { app, detailEl } from './dom';
import { state } from './state';

const root = document.documentElement;
/** clé du titre → teinte calculée (null : pas de teinte possible), ou promesse en cours. */
type Tone = [number, number, number];
const cache = new Map<string, Tone | null | Promise<Tone | null>>();

/** Miniature TMDB de 92 px de la même image (n'importe quelle taille d'origine). Autre hôte : null. */
export function thumbOf(url: string | null | undefined): string | null {
  if (!url || !/^https:\/\/image\.tmdb\.org\/t\/p\/[^/]+\//.test(url)) return null;
  return url.replace(/(\/t\/p\/)[^/]+\//, '$1w92/');
}

function rgbToHsl(r: number, g: number, b: number): Tone {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

/**
 * Teinte dominante d'une image en pixels RGBA : moyenne pondérée par la saturation (couleurs vives) et par l'éloignement
 * du noir et du blanc (les bandes sombres et les ciels brûlés ne comptent presque pas). Renvoie [h, s, l] ou null.
 */
export function dominant(data: ArrayLike<number>): Tone | null {
  let r = 0; let g = 0; let b = 0; let w = 0; let sTot = 0; let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const [, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    const k = s * s * Math.max(0, 1 - Math.abs(l - 0.5) * 1.8) + 0.002;
    r += data[i] * k; g += data[i + 1] * k; b += data[i + 2] * k; w += k;
    sTot += s; n++;
  }
  if (!n || !w) return null;
  const [h, s, l] = rgbToHsl(r / w, g / w, b / w);
  // Image presque sans couleur : saturation ramenée à celle de l'image entière (pas de teinte inventée).
  return [h, Math.min(s, (sTot / n) * 1.6), l];
}

const hsl = (h: number, s: number, l: number, a = 1): string => 'hsl(' + Math.round(h) + ' ' + Math.round(s * 100) + '% ' + Math.round(l * 100) + '%' + (a < 1 ? ' / ' + a : '') + ')';

/** Couleurs de l'interface pour une teinte [h, s, l]. */
export function paletteOf(tone: readonly number[]): { bg: string; glow: string } {
  const [h, s] = tone;
  return {
    bg: hsl(h, Math.min(0.42, s * 0.6), 0.075),
    glow: hsl(h, Math.min(0.8, s + 0.1), 0.45, 0.34),
  };
}

function load(url: string): Promise<Tone | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 24; c.height = 14;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (!ctx) { resolve(null); return; }
        ctx.drawImage(img, 0, 0, 24, 14);
        resolve(dominant(ctx.getImageData(0, 0, 24, 14).data));
      } catch (_) { resolve(null); } // canevas « sali » (pas de CORS) : pas de teinte
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** Teinte d'un titre (mise en cache) ; `url` : image de fond si on la connaît mieux que le catalogue. */
export function toneOf(key: string, url?: string): Promise<Tone | null> {
  if (cache.has(key)) return Promise.resolve(cache.get(key) as Tone | null);
  const it = state.byKey.get(key);
  const thumb = thumbOf(url || (it && it.backdrop) || '');
  if (!thumb) return Promise.resolve(null);
  const p = load(thumb).then((tone) => { cache.set(key, tone); return tone; });
  cache.set(key, p);
  return p;
}

/** Calcul anticipé (survol d'une affiche) : la fiche trouvera la couleur prête. */
export function warmTint(key: string): void {
  if (isTvLite()) return;
  void toneOf(key);
}

/** Teinte déterministe sans décodage <canvas> pour la box Android TV (compositing pur GPU). */
function liteGlowFor(key: string): string {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return hsl((h >>> 0) % 360, 0.62, 0.44, 0.24);
}

let tintHost: HTMLElement | null = null;
let tintActive = 0;

function ensureTintLayers(): [HTMLElement, HTMLElement] | null {
  if (typeof document === 'undefined' || !document.body) return null;
  if (!tintHost || !tintHost.isConnected) {
    tintHost = document.createElement('div');
    tintHost.className = 'ls-tint-host';
    tintHost.setAttribute('aria-hidden', 'true');
    const a = document.createElement('div');
    const b = document.createElement('div');
    a.className = 'ls-tint-layer';
    b.className = 'ls-tint-layer';
    tintHost.append(a, b);
    document.body.prepend(tintHost);
  }
  return [tintHost.children[0] as HTMLElement, tintHost.children[1] as HTMLElement];
}

/** Crossfade GPU (opacity 0 → 1 sur 2 calques alternés) sans animer @property --bg / --ls-glow sur :root. */
export function applyLiteTint(key: string): void {
  const layers = ensureTintLayers();
  if (!layers) return;
  if (!key || root.dataset.themeBase === 'light') {
    layers[0].classList.remove('is-on');
    layers[1].classList.remove('is-on');
    return;
  }
  const nextIdx = tintActive ^ 1;
  const next = layers[nextIdx]!;
  const prev = layers[tintActive]!;
  next.style.setProperty('--ls-layer-glow', liteGlowFor(key));
  next.classList.add('is-on');
  prev.classList.remove('is-on');
  tintActive = nextIdx;
}

let shown = '';
/** Applique la teinte d'un titre (ou retire toute teinte avec ''). La dernière demande gagne. */
function show(key: string, url?: string) {
  if (key === shown) return;
  shown = key;
  // Box Android TV : 2 calques alternés en pure opacité, zéro canvas getImageData ni recalcul :root.
  if (isTvLite()) { applyLiteTint(key); return; }
  // Ambiance claire : la teinte (fond sombre teinté) n'a pas de sens, on garde le fond du thème.
  if (!key || root.dataset.themeBase === 'light') { clear(); return; }
  toneOf(key, url).then((tone) => {
    if (shown !== key) return;
    if (!tone) { clear(); return; }
    const p = paletteOf(tone);
    root.style.setProperty('--bg', p.bg);
    root.style.setProperty('--ls-glow', p.glow);
    root.classList.add('is-tinted');
  });
}
function clear() {
  root.style.removeProperty('--bg');
  root.style.removeProperty('--ls-glow');
  root.classList.remove('is-tinted');
}

/** Titre à l'écran : fiche ouverte, sinon diapositive courante de l'accueil, sinon aucun. */
function sync() {
  if (state.inDetail) {
    const fiche = (detailEl as HTMLElement).querySelector('.fiche:not(.f-error)');
    if (!fiche || state.kind !== 'fiche' || !state.ficheKey) { show(''); return; }
    const img = fiche.querySelector<HTMLImageElement>('.f-bg > img');
    show(state.ficheKey, img ? img.currentSrc || img.src : '');
    return;
  }
  // Box Android TV : pas de teinte qui suit la une. Chaque changement de teinte recalcule le style de toute la page
  // (variables sur la racine), soit ~60 ms par diapositive sur la box ; la fiche garde la sienne (un seul calcul).
  if (root.dataset.tvLite) { show(''); return; }
  const slide = (app as HTMLElement).querySelector<HTMLElement>('.hero-slide.is-current[data-slide-key]');
  show(slide ? slide.dataset.slideKey || '' : '');
}

let queued = false;
const later = () => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; sync(); });
};

if (typeof window !== 'undefined') {
  window.addEventListener('ls-tint-sync', (e) => {
    const detail = (e as CustomEvent<{ key?: string }>).detail;
    if (isTvLite()) show(detail?.key || '');
    else later();
  });
}

const supported = typeof MutationObserver === 'function' && typeof document.createElement('canvas').getContext === 'function';
if (supported && detailEl && app && !isTvLite()) {
  // Fiche : contenu remplacé (squelette, puis fiche complète). Accueil : diapositive courante qui change.
  new MutationObserver(later).observe(detailEl, { childList: true });
  new MutationObserver((records) => {
    for (const r of records) {
      const t = r.target as Element;
      if (r.type === 'childList' || (t.classList && t.classList.contains('hero-slide'))) { later(); return; }
    }
  }).observe(app, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true });
  // Accueil ↔ autre écran : #app et #detail changent de visibilité.
  new MutationObserver(later).observe(detailEl, { attributes: true, attributeFilter: ['hidden'] });
  later();
}
