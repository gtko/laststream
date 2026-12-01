// « Qui est à l'écran ? » (LAST-1692) : on ne nomme qu'un acteur sûr, une seule fois, et les cadres suivent l'affichage.
import { describe, expect, it } from 'vitest';
import { boxOnScreen, distance, largerPhoto, matchFaces, MAX_DISTANCE, type CastRef, type FaceFound } from '../src/faces/match';

const v = (...xs: number[]) => Float32Array.from(xs);
const box = (x: number) => ({ x, y: 10, width: 50, height: 50 });
const alice = { id: 1, name: 'Alice', role: 'Reine' };
const bob = { id: 2, name: 'Bob', role: 'Roi' };
const refs: CastRef[] = [
  { person: alice, descriptors: [v(0, 0, 0)] },
  { person: bob, descriptors: [v(1, 0, 0), v(0.9, 0.1, 0)] },
  { person: { id: 3, name: 'Sans photo', role: '' }, descriptors: [] },
];

describe('matchFaces', () => {
  it('nomme le plus proche quand il est sûr, trié de gauche à droite', () => {
    const faces: FaceFound[] = [{ box: box(300), descriptor: v(0.92, 0.08, 0) }, { box: box(20), descriptor: v(0.05, 0, 0) }];
    const out = matchFaces(faces, refs);
    expect(out.map((m) => m.person && m.person.name)).toEqual(['Alice', 'Bob']);
    expect(out[1].distance).toBeLessThan(0.05); // plus proche des deux photos de Bob
  });

  it('ne nomme personne quand c’est trop loin', () => {
    const out = matchFaces([{ box: box(0), descriptor: v(0, 0, MAX_DISTANCE + 0.01) }], [refs[0]]);
    expect(out[0].person).toBeNull();
  });

  it('ne nomme personne quand deux acteurs sont trop proches l’un de l’autre', () => {
    const out = matchFaces([{ box: box(0), descriptor: v(0.5, 0, 0) }], refs);
    expect(out[0].person).toBeNull();
  });

  it('un acteur ne nomme qu’un visage : le plus proche', () => {
    const out = matchFaces([{ box: box(0), descriptor: v(0, 0.2, 0) }, { box: box(100), descriptor: v(0, 0.05, 0) }], refs);
    expect(out.map((m) => m.person && m.person.name)).toEqual([null, 'Alice']);
  });

  it('sans casting exploitable, aucun nom', () => {
    expect(matchFaces([{ box: box(0), descriptor: v(0, 0, 0) }], [refs[2]])[0].person).toBeNull();
  });
});

describe('outils', () => {
  it('distance euclidienne', () => {
    expect(distance([0, 3], [4, 0])).toBe(5);
  });

  it('photo TMDB en h632', () => {
    expect(largerPhoto('https://image.tmdb.org/t/p/w185/abc.jpg')).toBe('https://image.tmdb.org/t/p/h632/abc.jpg');
    expect(largerPhoto('https://exemple.org/a.jpg')).toBe('https://exemple.org/a.jpg');
  });

  it('cadre placé selon object-fit (bandes noires de contain, débord de cover)', () => {
    const src = { width: 1920, height: 800 };
    const el = { width: 960, height: 540 };
    // contain : échelle 0,5, bandes de 70 px en haut et en bas
    expect(boxOnScreen({ x: 100, y: 100, width: 200, height: 200 }, src, el, 'contain')).toEqual({ x: 50, y: 120, width: 100, height: 100 });
    // cover : échelle 0,675, débord horizontal
    const c = boxOnScreen({ x: 960, y: 400, width: 0, height: 0 }, src, el, 'cover');
    expect(c.x).toBeCloseTo(480);
    expect(c.y).toBeCloseTo(270);
    // fill : échelles séparées
    expect(boxOnScreen({ x: 1920, y: 800, width: 0, height: 0 }, src, el, 'fill')).toEqual({ x: 960, y: 540, width: 0, height: 0 });
  });
});
