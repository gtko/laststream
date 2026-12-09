// « Qui est à l'écran ? » : portraits qui défilent pendant la recherche, visée sur les visages, puis révélation (LAST-1715).
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../src/faces/recognize', () => ({ prepare: async () => {}, FrameProtectedError: class extends Error {} }));
const alice = { id: 1, name: 'Alice', role: 'Reine', photo: 'https://img/a.jpg' };
const bob = { id: 2, name: 'Bob', role: 'Roi', photo: 'https://img/b.jpg' };
const box = { x: 10, y: 10, width: 50, height: 50 };
let finish: () => void = () => {};
let hooks: { spotted(f: unknown[]): void; found(f: unknown[]): void; progress(s: string, d: number, t: number, p: unknown): void } | null = null;
const points = Array.from({ length: 68 }, (_, i) => [15 + (i % 10) * 3, 15 + Math.floor(i / 10) * 5] as [number, number]);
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
  it('portraits qui défilent, points d’analyse sur les visages, puis cadre verrouillé', async () => {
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
    // Analyse instantanée (LAST-1732, en pointillés fins façon iOS depuis LAST-1740) : dès la détection, avant toute
    // comparaison, des points réguliers suivent les traits du visage, avec un reflet décalé ; ni maillage ni portrait.
    hooks!.spotted([{ box, points }]);
    const dots = root.querySelector<SVGSVGElement>('.lp-who-dots')!;
    expect(dots).not.toBeNull();
    const circles = [...dots.querySelectorAll('circle')];
    expect(circles.length).toBeGreaterThan(20);
    expect(dots.querySelectorAll('path')).toHaveLength(0);
    expect(Number(circles[0]!.getAttribute('r'))).toBeLessThanOrEqual(0.9);
    const delays = circles.map((c) => parseInt(c.style.getPropertyValue('--d'), 10));
    expect(Math.min(...delays)).toBeLessThan(Math.max(...delays));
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
    // Plus de morphing (LAST-1740) : aucun portrait posé sur le visage, le cadre se verrouille tout de suite.
    expect(root.querySelector('.lp-who-ghost')).toBeNull();
    expect(parseInt(root.querySelector<HTMLElement>('.lp-who-face')!.style.animationDelay || '0', 10)).toBeLessThan(500);
    const conf = root.querySelector('.lp-who-conf')!;
    expect(conf.textContent).not.toBe('Ressemblance 100 %'); // monte encore
    await vi.waitFor(() => expect(conf.textContent).toBe('Ressemblance 100 %'), { timeout: 3000 });
  });
});
