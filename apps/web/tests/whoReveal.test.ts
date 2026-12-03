// « Qui est à l'écran ? » : portraits qui défilent pendant la recherche, visée sur les visages, puis révélation (LAST-1715).
import { beforeAll, describe, expect, it, vi } from 'vitest';

// Portrait d'Alice : repères connus (yeux, nez, bouche), comme après le calcul de son empreinte.
const portrait = { shape: { pts: [[60, 80], [100, 80], [80, 105], [65, 125], [95, 125]] as [number, number][], oval: { cx: 80, cy: 100, rx: 40, ry: 55 }, luma: 200 }, width: 160, height: 200 };
vi.mock('../src/faces/recognize', () => ({ prepare: async () => {}, FrameProtectedError: class extends Error {}, photoShape: (url: string) => (url.includes('/a.jpg') ? portrait : null) }));
const alice = { id: 1, name: 'Alice', role: 'Reine', photo: 'https://img/a.jpg' };
const bob = { id: 2, name: 'Bob', role: 'Roi', photo: 'https://img/b.jpg' };
const box = { x: 10, y: 10, width: 50, height: 50 };
let finish: () => void = () => {};
let hooks: { spotted(f: unknown[]): void; found(f: unknown[]): void; progress(s: string, d: number, t: number, p: unknown): void } | null = null;
// Visage du film : mêmes traits deux fois plus petits, décalés (le portrait doit s'y recaler).
const shape = { pts: [[20, 25], [40, 25], [30, 37.5], [22.5, 47.5], [37.5, 47.5]] as [number, number][], oval: { cx: 30, cy: 35, rx: 20, ry: 27 }, luma: 50 };
const points = Array.from({ length: 68 }, (_, i) => [15 + (i % 10) * 3, 15 + Math.floor(i / 10) * 5] as [number, number]);
vi.mock('../src/faces/identify', () => ({
  identify: (_f: unknown, _c: unknown, opts: NonNullable<typeof hooks>) => new Promise((resolve) => {
    hooks = opts;
    finish = () => resolve({ found: [{ box }], matches: [{ box, person: alice, likely: false, distance: 0.3, candidates: [{ person: alice, distance: 0.3, likeness: 100 }], prints: [], shape }] });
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
    // Scan instantané (LAST-1732) : le tracé des repères apparaît dès la détection, avant toute comparaison.
    hooks!.spotted([{ box, points }]);
    const mesh = root.querySelector<HTMLElement>('.lp-who-mesh-face')!;
    expect(mesh).not.toBeNull();
    expect(mesh.querySelectorAll('.lp-who-mesh circle')).toHaveLength(68);
    expect(mesh.querySelectorAll('.lp-who-feat path').length).toBeGreaterThan(5);
    // Le même visage, retrouvé avec son empreinte, n'a pas de cadre de visée en plus de son tracé.
    hooks!.found([{ box }]);
    expect(root.querySelectorAll('.lp-who-aim')).toHaveLength(0);
    hooks!.progress('cast', 1, 2, bob);
    expect(root.querySelector('.lp-who-scan-name')!.textContent).toBe('Bob');
    finish();
    await flush();
    expect(root.querySelector('.lp-who-scan')).toBeNull();
    expect(root.querySelector('.lp-who-trace')!.classList.contains('is-done')).toBe(true);
    expect(root.querySelector('.lp-who-face.is-lock')).not.toBeNull();
    expect(root.querySelector('.lp-who-card.is-reveal')).not.toBeNull();
    // Morphing recalé (LAST-1732) : portrait en grand, posé par une similitude qui envoie ses yeux sur ceux du film
    // (échelle 0,5 et décalage), découpé en ovale, assombri vers la lumière de la scène ; le cadre se verrouille après.
    const ghost = root.querySelector<HTMLElement>('.lp-who-ghost')!;
    const img = ghost.querySelector<HTMLImageElement>('img')!;
    expect(img.getAttribute('src')).toBe('https://img/a.jpg');
    expect(img.style.transform).toBe('matrix(0.5,0,0,0.5,-10,-15)');
    expect(img.style.getPropertyValue('--k')).toBe('0.250');
    expect(parseInt(root.querySelector<HTMLElement>('.lp-who-face')!.style.animationDelay, 10)).toBeGreaterThanOrEqual(1000);
    const conf = root.querySelector('.lp-who-conf')!;
    expect(conf.textContent).not.toBe('Ressemblance 100 %'); // monte encore
    await vi.waitFor(() => expect(conf.textContent).toBe('Ressemblance 100 %'), { timeout: 3000 });
  });
});
