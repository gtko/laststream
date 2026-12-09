// Floutage des scènes sensibles : un échec (modèle introuvable…) est annoncé une fois, sur toutes les plateformes.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerSession } from '../src/player/sessionTypes';

const toast = vi.fn();
/** Comportement du faux analyseur : échec immédiat, ou scène à masquer (avec ou sans image d'aperçu). */
let scanner: 'fail' | 'hide' | 'preview' = 'fail';
const S: { ui: unknown; P: unknown } = { ui: null, P: null };

vi.mock('../src/player/sessionState.js', () => ({ S }));
vi.mock('../src/player/mpvFrame', () => ({ grabMpvFrame: vi.fn() }));
vi.mock('../src/data/sensitivePrefs', () => ({ getSensitive: () => ({ categories: ['blood'], mode: 'blur' }) }));
vi.mock('../src/data/auth', () => ({ isKidProfile: () => false }));
vi.mock('../src/sensitive/engine', () => ({
  SCANS_PER_SECOND: 3,
  HEADS: {},
  analyzeFrame: () => Promise.reject(new Error('model_http_404')),
  disposeSensitive: vi.fn(),
  startScanner: (h: { failed(reason: string): void; apply(d: unknown, preview?: unknown): void }) => {
    if (scanner === 'fail') h.failed('model_http_404');
    else h.apply({ hidden: true, reasons: ['blood', 'autre'] }, scanner === 'preview' ? document.createElement('canvas') : undefined);
    return { seeked() {}, stop() {} };
  },
}));

const { sensitiveTick, stopSensitive } = await import('../src/player/sessionSensitive');
const MSG = 'Le floutage des scènes sensibles n’a pas pu démarrer.';
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  stopSensitive();
  scanner = 'fail';
  toast.mockClear();
  const root = document.createElement('div');
  S.ui = { toast, root, video: document.createElement('video') };
});

describe('floutage : annonce d’échec', () => {
  it('web / Windows : modèle introuvable → toast', async () => {
    const engine = { kind: 'html5', state: () => ({ paused: false }) };
    const p = { engine } as unknown as PlayerSession;
    S.P = p;
    sensitiveTick(p, { time: 0, rate: 1 });
    await flush(); await flush();
    expect(toast).toHaveBeenCalledWith(MSG, 6000);
  });

  it('Android (natif) : échec d’analyse → floutage coupé et même toast', async () => {
    let onFrame: (d: unknown) => void = () => {};
    const optional = vi.fn();
    const engine = { kind: 'native', optional, plugin: { addListener: (_n: string, fn: (d: unknown) => void) => { onFrame = fn; return { remove() {} }; } } };
    const p = { engine } as unknown as PlayerSession;
    S.P = p;
    sensitiveTick(p, { time: 0, rate: 1 });
    await vi.waitFor(() => expect(optional).toHaveBeenCalledWith('setSensitive', expect.objectContaining({ enabled: true })));
    onFrame({ jpeg: btoa('x') });
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith(MSG, 6000));
    expect(optional).toHaveBeenCalledWith('setSensitive', { enabled: false });
  });

  it('Android (natif) : l’arrêt coupe le floutage natif et retire l’écouteur', async () => {
    const optional = vi.fn();
    const remove = vi.fn();
    const engine = { kind: 'native', optional, plugin: { addListener: () => Promise.resolve({ remove }) } };
    const p = { engine } as unknown as PlayerSession;
    S.P = p;
    sensitiveTick(p, { time: 0, rate: 1 });
    await vi.waitFor(() => expect(optional).toHaveBeenCalledWith('setSensitive', expect.objectContaining({ enabled: true })));
    stopSensitive();
    expect(optional).toHaveBeenLastCalledWith('setSensitive', { enabled: false });
    await vi.waitFor(() => expect(remove).toHaveBeenCalled());
  });
});

describe('floutage : calque', () => {
  it('web : scène masquée avec son étiquette, « Afficher » la révèle', async () => {
    scanner = 'hide';
    const engine = { kind: 'html', state: () => ({ paused: false }) };
    const p = { engine } as unknown as PlayerSession;
    S.P = p;
    sensitiveTick(p, { time: 0, rate: 1 });
    const ui = S.ui as { root: HTMLElement; video: HTMLVideoElement };
    await vi.waitFor(() => expect(ui.root.querySelector('.lp-sensitive')).not.toBeNull());
    const layer = ui.root.querySelector('.lp-sensitive') as HTMLElement;
    expect(layer.hidden).toBe(false);
    expect(layer.textContent).toContain('sang');
    expect(layer.textContent).toContain('autre');
    expect(ui.video.classList.contains('is-sensitive')).toBe(true);
    (layer.querySelector('.lp-sensitive-show') as HTMLButtonElement).click();
    expect(layer.hidden).toBe(true);
    expect(ui.video.classList.contains('is-sensitive')).toBe(false);
  });

  it('Windows (mpv sous la page) : calque opaque qui redessine l’image analysée', async () => {
    scanner = 'preview';
    const engine = { kind: 'mpv', state: () => ({ paused: false }) };
    const p = { engine } as unknown as PlayerSession;
    S.P = p;
    sensitiveTick(p, { time: 0, rate: 1 });
    const ui = S.ui as { root: HTMLElement };
    await vi.waitFor(() => expect(ui.root.querySelector('.lp-sensitive')).not.toBeNull());
    const layer = ui.root.querySelector('.lp-sensitive') as HTMLElement;
    expect(layer.classList.contains('is-over')).toBe(true);
    expect(layer.hidden).toBe(false);
  });
});
