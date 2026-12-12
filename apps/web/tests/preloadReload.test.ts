// Rechargement sur échec de chargement à la demande : une fois par fenêtre de 5 minutes, jamais hors ligne.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CSS_RELOAD_GUARD_MS, CSS_RETRY_DELAYS_MS, failedStylesheet, installPreloadReload, RELOAD_GUARD_MS } from '../src/ui/preloadReload';

const reload = vi.fn();
let win: Window;
let store: Record<string, string>;

function fire(payload?: unknown) {
  const e = Object.assign(new Event('vite:preloadError', { cancelable: true }), { payload });
  win.dispatchEvent(e);
  return e;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-26T10:00:00Z'));
  reload.mockClear();
  store = {};
  win = Object.assign(new EventTarget(), {
    navigator: { onLine: true },
    location: { reload },
    sessionStorage: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } },
  }) as unknown as Window;
  installPreloadReload(win as Window & typeof globalThis);
});
afterEach(() => { vi.useRealTimers(); });

describe('installPreloadReload', () => {
  it('erreur levée par le code chargé (réseau de l’app) : pas de rechargement, l’erreur repart vers l’appelant', () => {
    const e = fire(Object.assign(new Error('network'), { name: 'UserApiError' }));
    expect(reload).not.toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(false);
  });

  it('fichier introuvable après une mise en ligne : rechargement', () => {
    const e = fire(new TypeError('Failed to fetch dynamically imported module: https://app.laststream.app/assets/retro-x.js'));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(true);
  });

  it('premier échec : un rechargement, erreur neutralisée', () => {
    const e = fire();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(true);
  });

  it('second échec dans les 5 minutes : rien', () => {
    fire();
    vi.advanceTimersByTime(RELOAD_GUARD_MS - 1000);
    const e = fire();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(false);
  });

  it('après 5 minutes : nouveau rechargement', () => {
    fire();
    vi.advanceTimersByTime(RELOAD_GUARD_MS + 1);
    fire();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('hors ligne : rien (l’état d’erreur s’affiche)', () => {
    (win as unknown as { navigator: { onLine: boolean } }).navigator.onLine = false;
    const e = fire();
    expect(reload).not.toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(false);
    expect(store['ls-preload-reload']).toBeUndefined();
  });

  it('sessionStorage qui lève : rien, sans exception', () => {
    (win as unknown as { sessionStorage: unknown }).sessionStorage = { getItem: () => { throw new Error('bloqué'); }, setItem: () => { throw new Error('bloqué'); } };
    expect(() => fire()).not.toThrow();
    expect(reload).not.toHaveBeenCalled();
  });
});

// LAST-1750 : en démo, sessionStorage est en mémoire et repart vide après chaque rechargement ; la garde horodatée ne tient pas.
describe('installPreloadReload, stockage éphémère (mode démo)', () => {
  function demoWin(navType: string) {
    const w = Object.assign(new EventTarget(), {
      navigator: { onLine: true },
      location: { reload },
      sessionStorage: { getItem: () => null, setItem: () => {} },
      performance: { getEntriesByType: () => [{ type: navType }] },
    }) as unknown as Window & typeof globalThis;
    installPreloadReload(w, { ephemeral: true });
    return w;
  }
  const fireOn = (w: Window) => { const e = new Event('vite:preloadError', { cancelable: true }); w.dispatchEvent(e); return e; };

  it('premier chargement : un rechargement', () => {
    const e = fireOn(demoWin('navigate'));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(true);
  });

  it('page déjà issue d’un rechargement : pas de nouveau rechargement (pas de boucle)', () => {
    const e = fireOn(demoWin('reload'));
    expect(reload).not.toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(false);
  });
});

// 2026-12-08 : une feuille de style en échec une seule fois laissait l'écran sans style pour tout l'onglet (Vite garde l'échec
// en mémoire) quand le rechargement des 5 minutes était déjà consommé. L'écran s'ouvre, la feuille est redemandée.
describe('installPreloadReload, feuille de style en échec', () => {
  const HREF = 'https://app.laststream.app/assets/settings-BvMJpTZh.css';
  const cssError = () => new Error(`Unable to preload CSS for ${HREF}`);
  let w: Window & typeof globalThis;
  const links = () => [...document.head.querySelectorAll('link[rel="stylesheet"]')] as HTMLLinkElement[];
  const first = () => { const l = links()[0]; if (!l) throw new Error('aucune feuille'); return l; };

  beforeEach(() => {
    document.head.innerHTML = '';
    store = {};
    w = Object.assign(new EventTarget(), {
      document,
      setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
      navigator: { onLine: true },
      location: { reload },
      sessionStorage: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } },
    }) as unknown as Window & typeof globalThis;
    installPreloadReload(w);
  });
  const fireCss = () => { const e = Object.assign(new Event('vite:preloadError', { cancelable: true }), { payload: cssError() }); w.dispatchEvent(e); return e; };

  it('lit l’adresse de la feuille dans le message de Vite', () => {
    expect(failedStylesheet(cssError())).toBe(HREF);
    expect(failedStylesheet(new TypeError('Failed to fetch dynamically imported module: x.js'))).toBeNull();
  });

  it('même si le rechargement des 5 minutes est consommé : l’écran s’ouvre et la feuille est redemandée', () => {
    store['ls-preload-reload'] = String(Date.now());
    const e = fireCss();
    expect(e.defaultPrevented).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    expect(links().map((l) => l.href)).toEqual([HREF]);
  });

  it('feuille de nouveau chargée : pas de rechargement', () => {
    fireCss();
    first().dispatchEvent(new Event('load'));
    expect(reload).not.toHaveBeenCalled();
  });

  /** Fait échouer la feuille à chaque essai, jusqu'au dernier. */
  const failAll = () => {
    for (let i = 0; i < CSS_RETRY_DELAYS_MS.length; i++) {
      if (i > 0) vi.advanceTimersByTime(CSS_RETRY_DELAYS_MS[i] ?? 0);
      first().dispatchEvent(new Event('error'));
    }
  };

  it('échecs pendant une mise en ligne : nouveaux essais espacés, pas de rechargement si un essai passe', () => {
    fireCss();
    first().dispatchEvent(new Event('error'));
    expect(links()).toHaveLength(0);
    vi.advanceTimersByTime(CSS_RETRY_DELAYS_MS[1] ?? 0);
    expect(links()).toHaveLength(1);
    expect(first().href).toBe(HREF + '?r=1');
    first().dispatchEvent(new Event('load'));
    expect(reload).not.toHaveBeenCalled();
  });

  it('feuille toujours introuvable après tous les essais : un rechargement, pas deux en une minute', () => {
    fireCss();
    failAll();
    expect(reload).toHaveBeenCalledTimes(1);
    fireCss();
    failAll();
    expect(reload).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(CSS_RELOAD_GUARD_MS + 1);
    fireCss();
    failAll();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('rechargement déjà pris : la feuille est redemandée au changement d’écran, et une fois chargée n’est plus relancée', () => {
    store['ls-preload-reload-css'] = String(Date.now());
    fireCss();
    failAll();
    expect(reload).not.toHaveBeenCalled();
    expect(links()).toHaveLength(0);
    w.dispatchEvent(new Event('hashchange'));
    expect(links()).toHaveLength(1);
    first().dispatchEvent(new Event('load'));
    w.dispatchEvent(new Event('hashchange'));
    expect(links()).toHaveLength(1);
  });

  it('hors ligne : pas de nouvel essai en boucle, relance au retour du réseau', () => {
    fireCss();
    (w.navigator as { onLine: boolean }).onLine = false;
    first().dispatchEvent(new Event('error'));
    vi.advanceTimersByTime(60_000);
    expect(links()).toHaveLength(0);
    expect(reload).not.toHaveBeenCalled();
    (w.navigator as { onLine: boolean }).onLine = true;
    w.dispatchEvent(new Event('online'));
    expect(links()).toHaveLength(1);
  });

  it('l’ancienne balise en échec est remplacée, pas doublée', () => {
    const old = document.createElement('link');
    old.rel = 'stylesheet';
    old.href = HREF;
    document.head.appendChild(old);
    fireCss();
    expect(links()).toHaveLength(1);
    expect(first()).not.toBe(old);
  });
});
