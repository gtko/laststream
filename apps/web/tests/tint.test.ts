// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';

let dominant: (data: Uint8ClampedArray) => (number | undefined)[] | null;
let paletteOf: (tone: number[]) => { bg: string; glow: string };
let thumbOf: (url: string) => string | null;

beforeAll(async () => {
  document.body.innerHTML = '<div id="app"></div><div id="detail" hidden></div><div id="modal" hidden><div class="modal"></div></div>' +
    '<div id="modal-body"></div><button id="modal-close"></button><div id="toast"></div>';
  ({ dominant, paletteOf, thumbOf } = await import('../src/ui/tint'));
});

const px = (...rgb: number[][]) => new Uint8ClampedArray(rgb.flatMap(([r = 0, g = 0, b = 0]) => [r, g, b, 255]));

describe('tint', () => {
  it('prend la miniature de 92 px d’une image TMDB, rien pour un autre hôte', () => {
    expect(thumbOf('https://image.tmdb.org/t/p/original/abc.jpg')).toBe('https://image.tmdb.org/t/p/w92/abc.jpg');
    expect(thumbOf('https://image.tmdb.org/t/p/w780/abc.jpg')).toBe('https://image.tmdb.org/t/p/w92/abc.jpg');
    expect(thumbOf('http://192.168.1.2:32400/photo/abc.jpg')).toBeNull();
    expect(thumbOf('')).toBeNull();
  });

  it('retient la couleur vive plutôt que le noir et le gris', () => {
    const tone = dominant(px([0, 0, 0], [5, 5, 5], [128, 128, 128], [20, 60, 200], [30, 70, 210]));
    expect(tone).not.toBeNull();
    const [h, s] = tone as number[];
    expect(h).toBeGreaterThan(210);
    expect(h).toBeLessThan(240);
    expect(s).toBeGreaterThan(0.3);
  });

  it('n’invente pas de teinte pour une image en noir et blanc', () => {
    const [, s] = dominant(px([10, 10, 10], [120, 120, 120], [240, 240, 240])) as number[];
    expect(s).toBeLessThan(0.05);
  });

  it('donne un fond très sombre et un halo translucide', () => {
    const p = paletteOf([30, 0.9, 0.5]);
    expect(p.bg).toBe('hsl(30 42% 8%)');
    expect(p.glow).toMatch(/^hsl\(30 80% 45% \/ 0\.34\)$/);
  });
});

describe('fondu de la teinte', () => {
  it('jamais sur la racine : chaque image recalculerait toute la page', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('src/styles/tint.css', 'utf8');
    expect(css).not.toMatch(/:root\s*\{[^}]*transition/);
  });
});
