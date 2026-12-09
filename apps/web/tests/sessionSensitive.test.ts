// Floutage des scènes sensibles : un échec (modèle introuvable…) est annoncé une fois, sur toutes les plateformes.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerSession } from '../src/player/sessionTypes';

const toast = vi.fn();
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
  startScanner: (h: { failed(reason: string): void }) => { h.failed('model_http_404'); return { seeked() {}, stop() {} }; },
}));

const { sensitiveTick, stopSensitive } = await import('../src/player/sessionSensitive');
const MSG = 'Le floutage des scènes sensibles n’a pas pu démarrer.';
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  stopSensitive();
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
});
