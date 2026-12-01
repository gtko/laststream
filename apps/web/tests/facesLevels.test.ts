// « Qui est à l'écran ? » : correction de luminosité avant la détection (scènes sombres).
import { describe, expect, it, vi } from 'vitest';
import { autoLevels } from '../src/faces/levels';
import { peopleToRefine } from '../src/faces/identify';

vi.mock('../src/faces/recognize', () => ({ castPrints: vi.fn(), facesIn: vi.fn() }));

const image = (values: number[]) => {
  const px = new Uint8ClampedArray(values.length * 4 * 4);
  for (let i = 0; i < values.length * 4; i++) { const v = values[i % values.length]; px.set([v, v, v, 255], i * 4); }
  return px;
};
const mean = (px: Uint8ClampedArray) => { let s = 0; for (let i = 0; i < px.length; i += 4) s += px[i]; return s / (px.length / 4); };

describe('autoLevels', () => {
  it('éclaircit une image sombre et étire ses niveaux', () => {
    const px = image(Array.from({ length: 64 }, (_, i) => 5 + i));
    const before = mean(px);
    autoLevels(px);
    expect(mean(px)).toBeGreaterThan(before * 1.8);
    expect(Math.max(...px.filter((_, i) => i % 4 === 0))).toBe(255);
  });

  it('laisse une image uniforme telle quelle', () => {
    const px = image([40, 41, 42]);
    const copy = px.slice();
    autoLevels(px);
    expect(px).toEqual(copy);
  });
});

describe('peopleToRefine', () => {
  const p = (id: number) => ({ id, name: 'P' + id, role: '' });
  it('prend les candidats des visages incertains, rang par rang, sans doublon ni visage reconnu', () => {
    const c = (id: number, d: number) => ({ person: p(id), distance: d, likeness: 50 });
    const box = { x: 0, y: 0, width: 1, height: 1 };
    const people = peopleToRefine([
      { box, person: null, likely: false, distance: 0.6, candidates: [c(1, 0.6), c(2, 0.65)] },
      { box, person: p(9), likely: false, distance: 0.4, candidates: [c(9, 0.4), c(8, 0.7)] },
      { box, person: null, likely: false, distance: 0.62, candidates: [c(3, 0.62), c(1, 0.66)] },
    ]);
    expect(people.map((x) => x.id)).toEqual([1, 3, 2]);
  });
});
