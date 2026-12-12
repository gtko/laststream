/* Chargement à la demande en échec (`vite:preloadError`) : un fichier a disparu après une mise en ligne, ou le réseau a coupé.
 * En ligne, un rechargement repart sur les bons fichiers ; hors ligne, il ne servirait à rien (l'état d'erreur s'affiche).
 * Un seul rechargement par fenêtre de 5 minutes (garde horodatée) : pas de boucle, mais un onglet resté ouvert qui
 * traverse deux mises en ligne peut se recharger de nouveau.
 * Mode démo : sessionStorage est en mémoire et repart vide à chaque chargement, la garde horodatée n'y tient pas. La page
 * ne se recharge alors que si elle n'est pas elle-même issue d'un rechargement (sinon boucle sans fin, LAST-1750). */
import { demoState } from '../demoBoot';
import { reloadIfNewBuild } from './staleBuild';

const KEY = 'ls-preload-reload';

/* Vite range aussi dans `vite:preloadError` toute erreur levée par la chaîne `import(…).then(…)` qu'il enveloppe (un appel
 * réseau de l'application qui échoue, par exemple) : seules les vraies erreurs de chargement de fichier rechargent la page.
 * Les autres repartent vers l'appelant, qui les traite (LAST-1755, recette : l'accueil se rechargeait sur une erreur réseau du récap). */
const LOAD_FAILURE = /dynamically imported module|Importing a module script failed|Unable to preload CSS|Failed to load module script|ChunkLoadError/i;

/** Vrai pour un fichier de l'application introuvable ou coupé en route ; faux pour une erreur levée par le code chargé. */
function isChunkLoadError(err: unknown) {
  if (err == null) return true;
  const msg = err instanceof Error ? err.message + ' ' + err.name : String(err);
  return LOAD_FAILURE.test(msg);
}
export const RELOAD_GUARD_MS = 5 * 60 * 1000;

/** Vrai si le document courant vient d'un rechargement (F5 ou location.reload). */
function wasReloaded(win: Window) {
  try {
    return (win.performance?.getEntriesByType?.('navigation')?.[0] as PerformanceNavigationTiming | undefined)?.type === 'reload';
  } catch (_) {
    return false;
  }
}

/* Feuille de style d'un écran chargé à la demande en échec (« Unable to preload CSS for <url> ») : Vite garde l'échec en
 * mémoire pour tout l'onglet et ne la redemande plus jamais ; l'écran s'affichait alors sans style (Réglages, 2026-12-08,
 * mises en ligne rapprochées + rechargement déjà consommé). On laisse l'écran s'ouvrir et on redemande la feuille nous-mêmes.
 * 2026-12-12 (Réglages › Apparence sans style 4 min après la v1.0.236) : un seul nouvel essai immédiat ne suffisait pas.
 * Pendant une mise en ligne, des serveurs servent encore l'ancienne version quelques secondes ; le nouvel essai tombait
 * dessus, puis le rechargement (garde d'une minute) était déjà pris et la feuille n'était plus jamais redemandée.
 * Désormais : nouveaux essais espacés (CSS_RETRY_DELAYS_MS), puis rechargement si la garde le permet, et sinon la feuille
 * reste « en attente » et est redemandée à chaque changement d'écran, au retour du réseau et quand l'onglet revient. */
const CSS_FAILURE = /Unable to preload CSS for (\S+)/;
const CSS_KEY = 'ls-preload-reload-css';
export const CSS_RELOAD_GUARD_MS = 60 * 1000;
/** Délais des nouveaux essais d'une feuille en échec, avant le rechargement : environ 25 s en tout. */
export const CSS_RETRY_DELAYS_MS: readonly number[] = [0, 1500, 4000, 8000, 12000];

/**
 * Recharge si la garde horodatée `key` le permet (une fois par `windowMs`). Vrai si le rechargement est lancé.
 */
function guardedReload(win: Window, key: string, windowMs: number) {
  try {
    const last = Number(win.sessionStorage.getItem(key));
    const now = Date.now();
    if (last && now - last < windowMs) return false;
    win.sessionStorage.setItem(key, String(now));
  } catch (_) { return false; }
  win.location.reload();
  return true;
}

/** Chemin d'une adresse de feuille, sans requête : l'ancienne balise et les nouveaux essais (?r=n) se reconnaissent. */
function stylesheetPath(win: Window, href: string) {
  try { return new URL(href, win.location?.href || undefined).pathname; } catch (_) { return href.split('?')[0] ?? href; }
}

/** Feuilles en échec par fenêtre : chemin → essai en cours (vrai) ou en attente d'un nouveau déclencheur (faux). */
const pendingSheets = new WeakMap<Window, Map<string, { href: string; busy: boolean }>>();
function pendingOf(win: Window) {
  let m = pendingSheets.get(win);
  if (!m) { m = new Map(); pendingSheets.set(win, m); }
  return m;
}

/** Retire les balises de la feuille `path` ; garde `keep` (celle qui vient de charger). */
function removeSheets(win: Window, path: string, keep?: Element) {
  for (const old of win.document.querySelectorAll('link[rel="stylesheet"]')) {
    if (old !== keep && stylesheetPath(win, (old as HTMLLinkElement).href) === path) old.remove();
  }
}

/**
 * Redemande la feuille `href` avec une nouvelle balise, essai `attempt` de CSS_RETRY_DELAYS_MS. Après le dernier essai :
 * rechargement (garde d'une minute) ou, s'il est déjà pris, feuille laissée en attente (relancée par resumePendingSheets).
 */
function retryStylesheet(win: Window, href: string, attempt = 0) {
  const doc = win.document;
  if (!doc || !doc.head) return;
  const path = stylesheetPath(win, href);
  const pending = pendingOf(win);
  const entry = pending.get(path) ?? { href, busy: false };
  entry.busy = true;
  pending.set(path, entry);
  removeSheets(win, path);
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.crossOrigin = '';
  // Requête différente à chaque essai : aucun cache (navigateur ou réseau) ne ressert l'échec ; le serveur l'ignore.
  link.href = attempt === 0 ? href : href + (href.includes('?') ? '&' : '?') + 'r=' + attempt;
  link.addEventListener('load', () => {
    pending.delete(path);
    removeSheets(win, path, link);
  });
  link.addEventListener('error', () => {
    link.remove();
    const offline = win.navigator && win.navigator.onLine === false;
    const next = CSS_RETRY_DELAYS_MS[attempt + 1];
    if (!offline && next !== undefined) {
      win.setTimeout(() => retryStylesheet(win, href, attempt + 1), next);
      return;
    }
    entry.busy = false; // en attente : changement d'écran, retour du réseau ou de l'onglet
    if (!offline) guardedReload(win, CSS_KEY, CSS_RELOAD_GUARD_MS);
  });
  doc.head.appendChild(link);
}

/** Relance les feuilles restées en échec (aucun essai en cours). */
function resumePendingSheets(win: Window) {
  if (win.navigator && win.navigator.onLine === false) return;
  for (const entry of pendingOf(win).values()) {
    if (!entry.busy) retryStylesheet(win, entry.href, 0);
  }
}

/**
 * Adresse de la feuille de style en échec, ou null si l'erreur n'est pas un échec de feuille de style.
 */
export function failedStylesheet(err: unknown): string | null {
  const msg = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const m = CSS_FAILURE.exec(msg);
  return m?.[1] ?? null;
}

/**
 * @param {Window & typeof globalThis} [win]
 * @param {{ ephemeral?: boolean }} [opts]
 */
export function installPreloadReload(win = window, { ephemeral = demoState.flags.on } = {}) {
  const resume = () => resumePendingSheets(win);
  win.addEventListener('hashchange', resume);
  win.addEventListener('online', resume);
  win.addEventListener('focus', resume);
  win.addEventListener('vite:preloadError', (e) => {
    const payload = (e as Event & { payload?: unknown }).payload;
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
      // Garde déjà prise (mises en ligne rapprochées) : rechargement seulement si une autre version est en ligne (staleBuild).
      if (last && now - last < RELOAD_GUARD_MS) { void reloadIfNewBuild(); return; }
      win.sessionStorage.setItem(KEY, String(now));
    } catch (_) { return; }
    e.preventDefault();
    win.location.reload();
  });
}
