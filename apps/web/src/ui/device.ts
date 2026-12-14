/* Type d'appareil (ODY-234) : aucune détection TV n'existait côté web. Une TV Android est reconnue à l'app native et à un
 * agent utilisateur de téléviseur ou à l'absence de pointeur ; une TV ou un projecteur LG (webOS, LAST-1643) à son agent
 * utilisateur seul (la Magic Remote est un pointeur) ; localStorage['laststream.ui.tv'] vaut '1' (interface TV forcée : essai sur
 * ordinateur, tests) ou '0' (jamais), voir setTvMode. Le mode s'applique via <html data-device="tv">, sur lequel s'appuient les styles dédiés. */
import { isAndroidApp } from '../data/config';

const TV_FORCE_KEY = 'laststream.ui.tv';
const TV_UA = /Android TV|GoogleTV|AFT|BRAVIA|SMART-TV/i;
/** webOS de LG : « Web0S » (avec un zéro) dans l'agent utilisateur des TV et projecteurs, « webOS » sur les plus anciens. */
const WEBOS_UA = /Web0S|webOS/;

/** Choix fait à la main sur cet appareil : '1' interface TV, '0' jamais, null détection automatique. */
function forced(): string | null {
  try { return localStorage.getItem(TV_FORCE_KEY); } catch (_) { return null; }
}

/**
 * Force (ou retire) l'interface TV sur cet appareil, puis recharge : de nombreux écrans lisent le mode à leur rendu.
 * Réglages › Cet appareil, raccourci Ctrl+Alt+T, ou `?tv=1` / `?tv=0` dans l'adresse.
 */
export function setTvMode(on: boolean, reload = true): void {
  try { localStorage.setItem(TV_FORCE_KEY, on ? '1' : '0'); } catch (_) { /* stockage indisponible */ }
  if (reload) location.reload();
}

/** TV ou projecteur LG (webOS) : app Laststream (apps/webos) ou navigateur de la TV. */
export function isWebOs() {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  if (WEBOS_UA.test(ua)) return true;
  try { return typeof window !== 'undefined' && !!(window as Window & { PalmSystem?: unknown }).PalmSystem; } catch (_) { return false; }
}

export function isTvDevice() {
  const f = forced();
  if (f === '1') return true;
  if (f === '0') return false;
  if (isWebOs()) return true;
  if (!isAndroidApp()) return false;
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  if (TV_UA.test(ua)) return true;
  try { return !!(typeof matchMedia === 'function' && matchMedia('(pointer: none)').matches); } catch (_) { return false; }
}

/** `?tv=1` / `?tv=0` dans l'adresse : retenu sur l'appareil (test de l'interface TV sur un ordinateur). */
function tvFromUrl(): void {
  const m = /[?&]tv=([01])(?:&|$)/.exec(location.search);
  if (m) setTvMode(m[1] === '1', false);
}

// Dès le chargement : l'écran de connexion lit déjà le mode avant applyDeviceMode.
tvFromUrl();

/** Ctrl+Alt+T : bascule l'interface TV (essai au clavier sur l'app Windows ou un navigateur). */
function onToggleKey(e: KeyboardEvent): void {
  if (!e.ctrlKey || !e.altKey || e.metaKey || e.shiftKey || e.code !== 'KeyT') return;
  e.preventDefault();
  setTvMode(!isTvDevice());
}

/* ---------------------------------------------------------------- Box Android TV ---------------------------------------------------------------- */

const TV_WIDTH_KEY = 'laststream.ui.tvWidth';
const PEEK_VIDEO_KEY = 'laststream.ui.peekVideo';
/** Largeurs de mise en page proposées (« Taille de l'interface ») : la page est dessinée sur cette largeur puis mise à l'écran. */
export const TV_WIDTHS = ['1280', '1600', '1920'] as const;
export type TvWidth = typeof TV_WIDTHS[number];
/**
 * 1600 par défaut (demande de gregoire, 2026-12-14 : à 1280 l'interface ressemblait à une page 720p agrandie). La
 * mise en page TV est fluide entre 1280 (largeur des captures de la CI) et 1920.
 */
const TV_WIDTH_DEFAULT: TvWidth = '1600';

/** App Android sur une TV (pas webOS, pas un ordinateur en interface TV forcée). */
export function isAndroidTvApp(): boolean {
  return isTvDevice() && isAndroidApp() && !isWebOs();
}

/**
 * Vidéo YouTube dans l'aperçu de l'accueil (#tv-peek / bandeau) : coupée par défaut sur box Android TV
 * (Ken Burns GPU sur le fond par défaut, réactivable dans Réglages › Cet appareil).
 */
export function peekVideoOn(): boolean {
  try {
    if (localStorage.getItem('laststream.ambient') === '0') return false;
    const v = localStorage.getItem(PEEK_VIDEO_KEY);
    if (v === '1') return true;
    if (v === '0') return false;
  } catch (_) { /* stockage indisponible */ }
  if (typeof document !== 'undefined' && document.documentElement.dataset.tvLite) return false;
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !(c && (c.saveData || /2g/.test(c.effectiveType || '')));
}

/** Active ou coupe les aperçus vidéo sur l'accueil (réglage propre à cet appareil). */
export function setPeekVideoOn(on: boolean): void {
  try { localStorage.setItem(PEEK_VIDEO_KEY, on ? '1' : '0'); } catch (_) { /* stockage indisponible */ }
}

export function tvUiWidth(): TvWidth {
  try {
    const v = localStorage.getItem(TV_WIDTH_KEY);
    if (v && (TV_WIDTHS as readonly string[]).includes(v)) return v as TvWidth;
  } catch (_) { /* stockage indisponible */ }
  return TV_WIDTH_DEFAULT;
}

/** Taille de l'interface sur la box : retenue sur l'appareil, appliquée tout de suite. */
export function setTvUiWidth(w: TvWidth): void {
  try { localStorage.setItem(TV_WIDTH_KEY, w); } catch (_) { /* stockage indisponible */ }
  applyTvViewport();
}

/**
 * La WebView d'une box compte en dp : 960×540 sur une TV 1080p (xhdpi), d'où une interface 1,33× trop grande. La page se dessine
 * sur une largeur fixe que la WebView met à l'écran (useWideViewPort, réglé par CapacitorBridgePlugin) ; une app plus ancienne
 * ignore la balise et garde l'ancien rendu.
 */
function applyTvViewport(): void {
  const meta = document.querySelector('meta[name="viewport"]');
  if (meta) meta.setAttribute('content', 'width=' + tvUiWidth() + ', user-scalable=no');
}

export function applyDeviceMode() {
  document.addEventListener('keydown', onToggleKey);
  const root = document.documentElement;
  if (isTvDevice()) root.dataset.device = 'tv'; else delete root.dataset.device;
  // Box Android TV : rendu allégé (styles/motion.css, ambientOn) et largeur de page fixe.
  if (isAndroidTvApp()) {
    root.dataset.tvLite = '1';
    applyTvViewport();
  } else delete root.dataset.tvLite;
}

// Dès le chargement : l'écran de connexion et « Qui regarde ? » ont déjà la bonne taille.
if (isAndroidTvApp()) applyTvViewport();
