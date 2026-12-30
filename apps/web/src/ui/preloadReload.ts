import { demoState } from '../demoBoot';
import { reloadIfNewBuild } from './staleBuild';

const KEY = 'ls-preload-reload';

const LOAD_FAILURE = /dynamically imported module|Importing a module script failed|Unable to preload CSS|Failed to load module script|ChunkLoadError/i;

function isChunkLoadError(err: unknown) {
  if (err == null) return true;
  const msg = err instanceof Error ? err.message + ' ' + err.name : String(err);
  return LOAD_FAILURE.test(msg);
}
export const RELOAD_GUARD_MS = 5 * 60 * 1000;

function wasReloaded(win: Window) {
  try {
    return (win.performance?.getEntriesByType?.('navigation')?.[0] as PerformanceNavigationTiming | undefined)?.type === 'reload';
  } catch (_) {
    return false;
  }
}

const CSS_FAILURE = /Unable to preload CSS for (\S+)/;
const CSS_KEY = 'ls-preload-reload-css';
export const CSS_RELOAD_GUARD_MS = 60 * 1000;
export const CSS_RETRY_DELAYS_MS: readonly number[] = [0, 1500, 4000, 8000, 12000];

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

function stylesheetPath(win: Window, href: string) {
  try { return new URL(href, win.location?.href || undefined).pathname; } catch (_) { return href.split('?')[0] ?? href; }
}

const pendingSheets = new WeakMap<Window, Map<string, { href: string; busy: boolean }>>();
function pendingOf(win: Window) {
  let m = pendingSheets.get(win);
  if (!m) { m = new Map(); pendingSheets.set(win, m); }
  return m;
}

function removeSheets(win: Window, path: string, keep?: Element) {
  for (const old of win.document.querySelectorAll('link[rel="stylesheet"]')) {
    if (old !== keep && stylesheetPath(win, (old as HTMLLinkElement).href) === path) old.remove();
  }
}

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
    entry.busy = false;
    if (!offline) guardedReload(win, CSS_KEY, CSS_RELOAD_GUARD_MS);
  });
  doc.head.appendChild(link);
}

function resumePendingSheets(win: Window) {
  if (win.navigator && win.navigator.onLine === false) return;
  for (const entry of pendingOf(win).values()) {
    if (!entry.busy) retryStylesheet(win, entry.href, 0);
  }
}

export function failedStylesheet(err: unknown): string | null {
  const msg = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const m = CSS_FAILURE.exec(msg);
  return m?.[1] ?? null;
}

export function installPreloadReload(win = window, { ephemeral = demoState.flags.on } = {}) {
  const resume = () => resumePendingSheets(win);
  win.addEventListener('hashchange', resume);
  win.addEventListener('online', resume);
  win.addEventListener('focus', resume);
  win.addEventListener('vite:preloadError', (e) => {
    const payload = (e as Event & { payload?: unknown }).payload;
    const css = failedStylesheet(payload);
    if (css) {
      e.preventDefault();
      retryStylesheet(win, css);
      return;
    }
    if (!isChunkLoadError(payload)) return;
    if (win.navigator && win.navigator.onLine === false) return;
    if (ephemeral && wasReloaded(win)) return;
    try {
      const last = Number(win.sessionStorage.getItem(KEY));
      const now = Date.now();
      if (last && now - last < RELOAD_GUARD_MS) { void reloadIfNewBuild(); return; }
      win.sessionStorage.setItem(KEY, String(now));
    } catch (_) { return; }
    e.preventDefault();
    win.location.reload();
  });
}
