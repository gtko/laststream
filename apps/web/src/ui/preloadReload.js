/* Chargement à la demande en échec (`vite:preloadError`) : un fichier a disparu après une mise en ligne, ou le réseau a coupé.
 * En ligne, un rechargement repart sur les bons fichiers ; hors ligne, il ne servirait à rien (l'état d'erreur s'affiche).
 * Un seul rechargement par fenêtre de 5 minutes (garde horodatée) : pas de boucle, mais un onglet resté ouvert qui
 * traverse deux mises en ligne peut se recharger de nouveau.
 * Mode démo : sessionStorage est en mémoire et repart vide à chaque chargement, la garde horodatée n'y tient pas. La page
 * ne se recharge alors que si elle n'est pas elle-même issue d'un rechargement (sinon boucle sans fin, LAST-1750). */
import { demoState } from '../demoBoot';

const KEY = 'ls-preload-reload';

/* Vite range aussi dans `vite:preloadError` toute erreur levée par la chaîne `import(…).then(…)` qu'il enveloppe (un appel
 * réseau de l'application qui échoue, par exemple) : seules les vraies erreurs de chargement de fichier rechargent la page.
 * Les autres repartent vers l'appelant, qui les traite (LAST-1755, recette : l'accueil se rechargeait sur une erreur réseau du récap). */
const LOAD_FAILURE = /dynamically imported module|Importing a module script failed|Unable to preload CSS|Failed to load module script|ChunkLoadError/i;

/** Vrai pour un fichier de l'application introuvable ou coupé en route ; faux pour une erreur levée par le code chargé. */
/** @param {unknown} err */
function isChunkLoadError(err) {
  if (err == null) return true;
  const msg = err instanceof Error ? err.message + ' ' + err.name : String(err);
  return LOAD_FAILURE.test(msg);
}
export const RELOAD_GUARD_MS = 5 * 60 * 1000;

/** Vrai si le document courant vient d'un rechargement (F5 ou location.reload). */
/** @param {Window} win */
function wasReloaded(win) {
  try {
    return win.performance?.getEntriesByType?.('navigation')?.[0]?.type === 'reload';
  } catch (_) {
    return false;
  }
}

/* Feuille de style d'un écran chargé à la demande en échec (« Unable to preload CSS for <url> ») : Vite garde l'échec en
 * mémoire pour tout l'onglet et ne la redemande plus jamais ; l'écran s'affichait alors sans style (Réglages, 2026-12-08,
 * mises en ligne rapprochées + rechargement déjà consommé). On laisse l'écran s'ouvrir, on redemande la feuille nous-mêmes,
 * et si elle a vraiment disparu (nouvelle version en ligne) on recharge, avec une garde propre aux feuilles de style. */
const CSS_FAILURE = /Unable to preload CSS for (\S+)/;
const CSS_KEY = 'ls-preload-reload-css';
export const CSS_RELOAD_GUARD_MS = 60 * 1000;

/**
 * Recharge si la garde horodatée `key` le permet (une fois par `windowMs`). Vrai si le rechargement est lancé.
 * @param {Window} win @param {string} key @param {number} windowMs
 */
function guardedReload(win, key, windowMs) {
  try {
    const last = Number(win.sessionStorage.getItem(key));
    const now = Date.now();
    if (last && now - last < windowMs) return false;
    win.sessionStorage.setItem(key, String(now));
  } catch (_) { return false; }
  win.location.reload();
  return true;
}

/**
 * Redemande la feuille `href` (nouvelle balise link) ; si elle échoue encore, recharge la page (garde d'une minute).
 * @param {Window} win @param {string} href
 */
function retryStylesheet(win, href) {
  const doc = win.document;
  if (!doc || !doc.head) return;
  for (const old of doc.querySelectorAll('link[rel="stylesheet"]')) {
    if (/** @type {HTMLLinkElement} */ (old).href === href) old.remove();
  }
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.crossOrigin = '';
  link.href = href;
  link.addEventListener('error', () => {
    link.remove();
    if (win.navigator && win.navigator.onLine === false) return;
    guardedReload(win, CSS_KEY, CSS_RELOAD_GUARD_MS);
  });
  doc.head.appendChild(link);
}

/**
 * Adresse de la feuille de style en échec, ou null si l'erreur n'est pas un échec de feuille de style.
 * @param {unknown} err
 * @returns {string | null}
 */
export function failedStylesheet(err) {
  const msg = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const m = CSS_FAILURE.exec(msg);
  return m?.[1] ?? null;
}

/**
 * @param {Window & typeof globalThis} [win]
 * @param {{ ephemeral?: boolean }} [opts]
 */
export function installPreloadReload(win = window, { ephemeral = demoState.flags.on } = {}) {
  win.addEventListener('vite:preloadError', (e) => {
    const payload = /** @type {{ payload?: unknown }} */ (e).payload;
    const css = failedStylesheet(payload);
    if (css) {
      e.preventDefault(); // l'écran s'ouvre ; sa feuille de style est redemandée juste après
      retryStylesheet(win, css);
      return;
    }
    if (!isChunkLoadError(payload)) return;
    if (win.navigator && win.navigator.onLine === false) return;
    if (ephemeral && wasReloaded(win)) return;
    try {
      const last = Number(win.sessionStorage.getItem(KEY));
      const now = Date.now();
      if (last && now - last < RELOAD_GUARD_MS) return;
      win.sessionStorage.setItem(KEY, String(now));
    } catch (_) { return; }
    e.preventDefault();
    win.location.reload();
  });
}
