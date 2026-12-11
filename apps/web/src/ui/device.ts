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

export function applyDeviceMode() {
  document.addEventListener('keydown', onToggleKey);
  const root = document.documentElement;
  if (isTvDevice()) root.dataset.device = 'tv'; else delete root.dataset.device;
}
