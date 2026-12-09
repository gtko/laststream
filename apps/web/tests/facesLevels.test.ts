// « Qui est à l'écran ? » : correction de luminosité avant la détection (scènes sombres).
import { describe, expect, it, vi } from 'vitest';
import { autoLevels } from '../src/faces/levels';
import { peopleToRefine } from '../src/faces/identify';

const castPrints = vi.fn();
const facesIn = vi.fn();
const learn = vi.fn();
vi.mock('../src/faces/recognize', () => ({ castPrints: (...a: unknown[]) => castPrints(...a), facesIn: (...a: unknown[]) => facesIn(...a), learn: (...a: unknown[]) => learn(...a) }));

const image = (values: number[]) => {
  const px = new Uint8ClampedArray(values.length * 4 * 4);
  for (let i = 0; i < values.length * 4; i++) { const v = values[i % values.length]; px.set([v!, v!, v!, 255], i * 4); }
  return px;
};
const mean = (px: Uint8ClampedArray) => { let s = 0; for (let i = 0; i < px.length; i += 4) s += px[i]!; return s / (px.length / 4); };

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
      { box, person: null, likely: false, prints: [], distance: 0.6, candidates: [c(1, 0.6), c(2, 0.65)] },
      { box, person: p(9), likely: false, prints: [], distance: 0.4, candidates: [c(9, 0.4), c(8, 0.7)] },
      { box, person: null, likely: false, prints: [], distance: 0.62, candidates: [c(3, 0.62), c(1, 0.66)] },
    ]);
    expect(people.map((x) => x.id)).toEqual([1, 3, 2]);
  });
});

describe('peopleToRefine, noms probables', () => {
  it('un nom seulement probable est aussi revérifié avec d’autres photos', () => {
    const p = (id: number) => ({ id, name: 'P' + id, role: '' });
    const c = (id: number, d: number) => ({ person: p(id), distance: d, likeness: 50 });
    const box = { x: 0, y: 0, width: 1, height: 1 };
    const people = peopleToRefine([{ box, person: p(4), likely: true, prints: [], distance: 0.6, candidates: [c(4, 0.6), c(5, 0.65)] }]);
    expect(people.map((x) => x.id)).toEqual([4, 5]);
  });
});

describe('identify : mémoire de la lecture', () => {
  it('un visage nommé avec certitude devient une référence, pas un nom probable', async () => {
    const { identify } = await import('../src/faces/identify');
    const v = (...xs: number[]) => Float32Array.from(xs);
    const a = { id: 1, name: 'A', role: '' };
    const b = { id: 2, name: 'B', role: '' };
    facesIn.mockResolvedValue([
      { box: { x: 0, y: 0, width: 50, height: 50 }, descriptor: v(0, 0, 0) },
      { box: { x: 100, y: 0, width: 50, height: 50 }, descriptor: v(0.55959, 0.36186, 0) }, // B probable (0,57 contre 0,625)
    ]);
    castPrints.mockResolvedValue([{ person: a, descriptors: [v(0.05, 0, 0)] }, { person: b, descriptors: [v(1, 0, 0)] }]);
    learn.mockReset();
    const r = await identify(document.createElement('canvas'), [a, b]);
    expect(r.matches[0]!.person).toBe(a);
    expect(r.matches[1]).toMatchObject({ person: b, likely: true });
    expect(learn).toHaveBeenCalledTimes(1);
    expect(learn).toHaveBeenCalledWith(1, [v(0, 0, 0)]);
  });
});

describe('identify : premiers rôles d’abord (LAST-1709)', () => {
  const v = (...xs: number[]) => Float32Array.from(xs);
  const cast = Array.from({ length: 20 }, (_, i) => ({ id: i, name: 'P' + i, role: '' }));
  // Chaque acteur a une empreinte bien à lui : l'acteur i est en (i, 0, 0).
  const refsOf = (people: typeof cast) => people.map((person) => ({ person, descriptors: [v(person.id, 0, 0)] }));
  const face = (x: number) => [{ box: { x: 0, y: 0, width: 50, height: 50 }, descriptor: v(x, 0, 0) }];

  it('s’arrête aux premiers rôles quand tous les visages y sont reconnus', async () => {
    const { identify } = await import('../src/faces/identify');
    facesIn.mockResolvedValue(face(3));
    castPrints.mockReset();
    castPrints.mockImplementation(async (people: typeof cast) => refsOf(people));
    const r = await identify(document.createElement('canvas'), cast);
    expect(r.matches[0]!.person).toBe(cast[3]);
    expect(castPrints).toHaveBeenCalledTimes(1);
    expect(castPrints.mock.calls[0]![0]).toHaveLength(12);
  });

  it('compare au reste du casting quand un visage reste inconnu, avec la progression sur tout le casting', async () => {
    const { identify } = await import('../src/faces/identify');
    facesIn.mockResolvedValue(face(17));
    castPrints.mockReset();
    castPrints.mockImplementation(async (people: typeof cast, progress?: (d: number, t: number) => void) => {
      people.forEach((_, i) => progress?.(i + 1, people.length));
      return refsOf(people);
    });
    const steps: number[] = [];
    const r = await identify(document.createElement('canvas'), cast, { progress: (s, d) => { if (s === 'cast' && d) steps.push(d); } });
    expect(r.matches[0]!.person).toBe(cast[17]);
    expect(castPrints).toHaveBeenCalledTimes(2);
    expect(castPrints.mock.calls[1]![0]).toHaveLength(8);
    expect(steps.at(-1)).toBe(20);
  });

  it('transmet le signal d’arrêt à chaque étape', async () => {
    const { identify } = await import('../src/faces/identify');
    const stop = new AbortController();
    facesIn.mockReset();
    facesIn.mockResolvedValue(face(3));
    castPrints.mockReset();
    castPrints.mockImplementation(async (people: typeof cast) => refsOf(people));
    await identify(document.createElement('canvas'), cast, { signal: stop.signal });
    expect(facesIn.mock.calls[0]![1]).toBe(stop.signal);
    expect(castPrints.mock.calls[0]![2]).toBe(stop.signal);
  });
});
