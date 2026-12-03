// « Qui est à l'écran ? » : l'analyse ne bloque jamais le lecteur (LAST-1709). Fermer l'arrête ; au-delà du délai
// maximal, elle s'arrête d'elle-même et propose le casting.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../src/faces/recognize', () => ({ prepare: async () => {}, FrameProtectedError: class extends Error {}, photoShape: () => null }));
const seen: AbortSignal[] = [];
vi.mock('../src/faces/identify', () => ({
  // Analyse qui ne finit jamais d'elle-même : seul le signal d'arrêt la termine.
  identify: (_f: unknown, _c: unknown, opts: { signal: AbortSignal }) => new Promise((_, reject) => {
    seen.push(opts.signal);
    opts.signal.addEventListener('abort', () => reject(new Error('who-aborted')));
  }),
}));

const { openWho } = await import('../src/player/whoView');
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };

function setup() {
  seen.length = 0;
  document.body.replaceChildren();
  const root = document.createElement('div');
  document.body.append(root);
  const canvas = document.createElement('canvas');
  const h = { person: vi.fn(), cast: vi.fn(), closed: vi.fn() };
  const source = { grab: async () => canvas, surface: () => ({ left: 0, top: 0, width: 640, height: 360, fit: 'contain' as const }), watch: () => () => {} };
  return { root, h, view: openWho(root, source, [], h) };
}

beforeAll(() => {
  (globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} disconnect() {} };
});
afterEach(() => { vi.useRealTimers(); seen.length = 0; });

describe('analyse annulable', () => {
  it('Fermer arrête l’analyse en cours', async () => {
    const { view, h } = setup();
    await flush();
    expect(seen).toHaveLength(1);
    view.close();
    expect(seen[0].aborted).toBe(true);
    expect(h.closed).toHaveBeenCalledWith(true);
  });

  it('au-delà du délai maximal, l’analyse s’arrête et le casting est proposé', async () => {
    vi.useFakeTimers();
    const { root, view } = setup();
    await vi.advanceTimersByTimeAsync(10);
    expect(seen).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(46000);
    expect(seen[0].aborted).toBe(true);
    expect(view.open).toBe(true);
    expect(root.textContent).toContain('trop long');
    expect(root.textContent).toContain('Voir tout le casting');
  });
});
