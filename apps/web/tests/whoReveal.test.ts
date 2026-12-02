// « Qui est à l'écran ? » : portraits qui défilent pendant la recherche, visée sur les visages, puis révélation (LAST-1715).
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../src/faces/recognize', () => ({ prepare: async () => {}, FrameProtectedError: class extends Error {} }));
const alice = { id: 1, name: 'Alice', role: 'Reine', photo: 'https://img/a.jpg' };
const bob = { id: 2, name: 'Bob', role: 'Roi', photo: 'https://img/b.jpg' };
const box = { x: 10, y: 10, width: 50, height: 50 };
let finish: () => void = () => {};
let hooks: { found(f: unknown[]): void; progress(s: string, d: number, t: number, p: unknown): void } | null = null;
vi.mock('../src/faces/identify', () => ({
  identify: (_f: unknown, _c: unknown, opts: NonNullable<typeof hooks>) => new Promise((resolve) => {
    hooks = opts;
    finish = () => resolve({ found: [{ box }], matches: [{ box, person: alice, likely: false, distance: 0.3, candidates: [{ person: alice, distance: 0.3, likeness: 100 }], prints: [] }] });
  }),
}));

const { openWho } = await import('../src/player/whoView');
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };

beforeAll(() => {
  (globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} disconnect() {} };
});

describe('animation de recherche et de révélation', () => {
  it('portraits qui défilent, visée sur les visages, puis cadre verrouillé et portrait révélé', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const source = { grab: async () => canvas, surface: () => ({ left: 0, top: 0, width: 640, height: 360, fit: 'contain' as const }), watch: () => () => {} };
    openWho(root, source, [alice, bob], { person: vi.fn(), cast: vi.fn(), closed: vi.fn() });
    await flush();
    // Les portraits du casting défilent (deux fois la liste, pour boucler).
    expect(root.querySelectorAll('.lp-who-reel-img')).toHaveLength(4);
    hooks!.found([{ box }]);
    expect(root.querySelectorAll('.lp-who-aim')).toHaveLength(1);
    hooks!.progress('cast', 1, 2, bob);
    expect(root.querySelector('.lp-who-scan-name')!.textContent).toBe('Bob');
    finish();
    await flush();
    expect(root.querySelector('.lp-who-scan')).toBeNull();
    expect(root.querySelector('.lp-who-aim')).toBeNull();
    expect(root.querySelector('.lp-who-face.is-lock')).not.toBeNull();
    expect(root.querySelector('.lp-who-card.is-reveal')).not.toBeNull();
    // Morphing (LAST-1727) : le portrait se pose sur le visage, le cadre se verrouille après, le score monte en direct.
    const ghost = root.querySelector<HTMLElement>('.lp-who-ghost')!;
    expect(ghost.querySelector('img')!.getAttribute('src')).toBe('https://img/a.jpg');
    expect(ghost.style.left).toBe(root.querySelector<HTMLElement>('.lp-who-face')!.style.left);
    expect(parseInt(root.querySelector<HTMLElement>('.lp-who-face')!.style.animationDelay, 10)).toBeGreaterThanOrEqual(1000);
    const conf = root.querySelector('.lp-who-conf')!;
    expect(conf.textContent).not.toBe('Ressemblance 100 %'); // monte encore
    await vi.waitFor(() => expect(conf.textContent).toBe('Ressemblance 100 %'), { timeout: 3000 });
  });
});
