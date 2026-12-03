// « Qui est à l'écran ? » à la pause : sur une image sans visage, rien ne s'affiche (pas de panneau qui clignote).
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../src/faces/recognize', () => ({ prepare: async () => {}, FrameProtectedError: class extends Error {}, photoShape: () => null }));
const alice = { id: 1, name: 'Alice', role: 'Reine', photo: 'https://img/a.jpg' };
const result = { found: [] as unknown[], matches: [] as unknown[], wait: null as Promise<void> | null };
vi.mock('../src/faces/identify', () => ({
  identify: async (_f: unknown, _c: unknown, opts: { found?(fs: unknown[]): void }) => { if (result.wait) await result.wait; opts.found?.(result.found); return result; },
}));

const { openWho } = await import('../src/player/whoView');
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };

function setup(auto: boolean) {
  document.body.replaceChildren();
  const root = document.createElement('div');
  const pause = document.createElement('div');
  pause.className = 'lp-pause';
  root.append(pause);
  document.body.append(root);
  const seen: string[] = [];
  new MutationObserver(() => {
    const layer = root.querySelector<HTMLElement>('.lp-who');
    if (layer && layer.style.display !== 'none') seen.push('layer');
    if (root.classList.contains('is-who')) seen.push('is-who');
  }).observe(root, { attributes: true, childList: true, subtree: true });
  const h = { auto, person: vi.fn(), cast: vi.fn(), closed: vi.fn() };
  const source = { grab: async () => document.createElement('canvas'), surface: () => ({ left: 0, top: 0, width: 640, height: 360, fit: 'contain' }), watch: () => () => {} };
  const view = openWho(root, source, [alice], h);
  return { root, h, view, seen, pause };
}

beforeAll(() => {
  (globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} disconnect() {} };
});

describe('ouverture automatique à la pause', () => {
  it('sans visage : le calque ne se montre jamais, l’écran de pause reste là', async () => {
    result.found = []; result.matches = [];
    const { h, view, seen, pause } = setup(true);
    await flush();
    expect(view.open).toBe(false);
    expect(h.closed).toHaveBeenCalled();
    expect(seen).toEqual([]);
    expect(pause.hidden).toBe(false);
    expect(view.key(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))).toBe(false);
  });

  it('avec un visage : le calque se montre dès que le visage est trouvé', async () => {
    result.found = [{ box: { x: 10, y: 10, width: 50, height: 50 } }];
    result.matches = [{ box: { x: 10, y: 10, width: 50, height: 50 }, person: alice, likely: false, distance: 0.3, candidates: [{ person: alice, distance: 0.3, likeness: 100 }] }];
    const { root, view, pause } = setup(true);
    await flush();
    expect(view.open).toBe(true);
    expect(root.querySelector<HTMLElement>('.lp-who')!.style.display).toBe('');
    expect(root.classList.contains('is-who')).toBe(true);
    expect(pause.hidden).toBe(true);
  });

  it('ouverture à la main : le calque se montre tout de suite', () => {
    result.found = []; result.matches = [];
    const { root } = setup(false);
    expect(root.querySelector<HTMLElement>('.lp-who')!.style.display).toBe('');
    expect(root.classList.contains('is-who')).toBe(true);
  });

  it('analyse lente : une simple pastille « je cherche » après 1,5 s, sans masquer l’écran de pause', async () => {
    result.found = []; result.matches = [];
    let done!: () => void;
    result.wait = new Promise<void>((r) => { done = r; });
    vi.useFakeTimers();
    const { root, pause, view } = setup(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(root.querySelector<HTMLElement>('.lp-who')!.style.display).toBe('none');
    await vi.advanceTimersByTimeAsync(600);
    const layer = root.querySelector<HTMLElement>('.lp-who')!;
    expect(layer.style.display).toBe('');
    expect(layer.classList.contains('is-pending')).toBe(true);
    expect(root.classList.contains('is-who')).toBe(false);
    expect(pause.hidden).toBe(false);
    vi.useRealTimers();
    done();
    result.wait = null;
    await flush();
    expect(view.open).toBe(false); // toujours pas de visage : la pastille s'en va
  });
});
