// « Qui est à l'écran ? » (LAST-1692) : on ne nomme qu'un acteur sûr, une seule fois, et les cadres suivent l'affichage.
import { describe, expect, it } from 'vitest';
import { boxOnScreen, distance, isProfile, largerPhoto, likeness, matchFaces, MAX_DISTANCE, plausibleFace, UNNAMED_MIN_SCORE, type CastRef, type FaceFound } from '../src/faces/match';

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
    expect(out[1]!.distance).toBeLessThan(0.05); // plus proche des deux photos de Bob
  });

  it('ne nomme personne quand c’est trop loin', () => {
    const out = matchFaces([{ box: box(0), descriptor: v(0, 0, MAX_DISTANCE + 0.01) }], [refs[0]!]);
    expect(out[0]!.person).toBeNull();
  });

  it('ne nomme personne quand deux acteurs sont trop proches l’un de l’autre', () => {
    const out = matchFaces([{ box: box(0), descriptor: v(0.45, 0, 0) }], refs);
    expect(out[0]!.person).toBeNull();
  });

  it('un acteur ne nomme qu’un visage : le plus proche', () => {
    const out = matchFaces([{ box: box(0), descriptor: v(0, 0.2, 0) }, { box: box(100), descriptor: v(0, 0.05, 0) }], refs);
    expect(out.map((m) => m.person && m.person.name)).toEqual([null, 'Alice']);
  });

  it('sans casting exploitable, aucun nom', () => {
    expect(matchFaces([{ box: box(0), descriptor: v(0, 0, 0) }], [refs[2]!])[0]!.person).toBeNull();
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

describe('candidats et nouvelles règles', () => {
  it('visage incertain : les acteurs ressemblants, du plus proche au moins proche, avec une ressemblance', () => {
    const out = matchFaces([{ box: box(0), descriptor: v(0.45, 0, 0) }], refs);
    expect(out[0]!.person).toBeNull();
    expect(out[0]!.likely).toBe(false);
    expect(out[0]!.candidates.map((c) => c.person.name)).toEqual(['Alice', 'Bob']);
    expect(out[0]!.candidates[0]!.likeness).toBeGreaterThan(out[0]!.candidates[1]!.likeness);
  });

  it('un peu plus loin mais très nettement devant le suivant : nommé', () => {
    const out = matchFaces([{ box: box(0), descriptor: v(0, 0.58, 0) }], refs);
    expect(out[0]!.person && out[0]!.person.name).toBe('Alice');
  });

  it('pas sûr mais nettement en tête (74 % contre 53 %) : nom annoncé comme probable', () => {
    const three: CastRef[] = [
      { person: alice, descriptors: [v(0.504, 0, 0)] },
      { person: bob, descriptors: [v(-0.588, 0, 0)] },
      { person: { id: 4, name: 'Carol', role: '' }, descriptors: [v(0, 0.62, 0)] },
    ];
    const out = matchFaces([{ box: box(0), descriptor: v(0, 0, 0) }], three);
    expect(out[0]!.person && out[0]!.person.name).toBe('Alice');
    expect(out[0]!.likely).toBe(true);
    expect(out[0]!.candidates.map((c) => c.likeness)).toEqual([74, 53, 45]);
  });

  it('55 % avec 12 points d’avance : nom annoncé comme probable', () => {
    const two: CastRef[] = [{ person: alice, descriptors: [v(0.58, 0, 0)] }, { person: bob, descriptors: [v(-0.628, 0, 0)] }];
    const out = matchFaces([{ box: box(0), descriptor: v(0, 0, 0) }], two);
    expect(out[0]!.person && out[0]!.person.name).toBe('Alice');
    expect(out[0]!.likely).toBe(true);
    expect(out[0]!.candidates.map((c) => c.likeness)).toEqual([55, 43]);
  });

  it('48 % avec 12 points d’avance (Ryu pris pour un autre) : non identifié', () => {
    const two: CastRef[] = [{ person: alice, descriptors: [v(0.608, 0, 0)] }, { person: bob, descriptors: [v(-0.656, 0, 0)] }];
    expect(matchFaces([{ box: box(0), descriptor: v(0, 0, 0) }], two)[0]!.person).toBeNull();
  });

  it('candidats à moins de 10 points l’un de l’autre : non identifié', () => {
    const two: CastRef[] = [{ person: alice, descriptors: [v(0.58, 0, 0)] }, { person: bob, descriptors: [v(-0.62, 0, 0)] }];
    expect(matchFaces([{ box: box(0), descriptor: v(0, 0, 0) }], two)[0]!.person).toBeNull();
  });

  it('autre prise du même visage (image d’origine) : la plus proche compte', () => {
    const out = matchFaces([{ box: box(0), descriptor: v(0.5, 0.5, 0), alt: [v(0.02, 0, 0)] }], refs);
    expect(out[0]!.person && out[0]!.person.name).toBe('Alice');
    expect(out[0]!.prints.length).toBe(2);
  });

  it('nom sûr : pas marqué probable', () => {
    const out = matchFaces([{ box: box(0), descriptor: v(0.05, 0, 0) }], refs);
    expect(out[0]!.likely).toBe(false);
  });

  it('en tête mais trop faible : non identifié', () => {
    const weak: CastRef[] = [{ person: alice, descriptors: [v(0.65, 0, 0)] }, { person: bob, descriptors: [v(-0.8, 0, 0)] }];
    const out = matchFaces([{ box: box(0), descriptor: v(0, 0, 0) }], weak);
    expect(out[0]!.person).toBeNull();
    expect(out[0]!.likely).toBe(false);
  });

  it('un nom sûr passe avant le même nom probable sur un autre visage', () => {
    const two: CastRef[] = [{ person: alice, descriptors: [v(0, 0, 0)] }, { person: bob, descriptors: [v(0.6, 0, 0)] }];
    // Visage de gauche : Alice probable (0,45 contre 0,53), plus proche que le visage de droite, où Alice est sûre (0,5 contre 1,1).
    const out = matchFaces([{ box: box(0), descriptor: v(0.2347, 0.384, 0) }, { box: box(100), descriptor: v(-0.5, 0, 0) }], two);
    expect(out[1]!.person && out[1]!.person.name).toBe('Alice');
    expect(out[0]!.person).toBeNull();
    expect(out[0]!.likely).toBe(false);
  });

  it('trop loin de tous : ni nom ni candidat', () => {
    const out = matchFaces([{ box: box(0), descriptor: v(0, 0, 3) }], refs);
    expect(out[0]!.person).toBeNull();
    expect(out[0]!.candidates).toEqual([]);
  });

  it('ressemblance : 100 % très proche, 0 % au-delà de 0,8', () => {
    expect(likeness(0.3)).toBe(100);
    expect(likeness(0.6)).toBe(50);
    expect(likeness(0.9)).toBe(0);
  });
});

describe('visage de profil (LAST-1714)', () => {
  // 68 repères : seuls comptent le coin extérieur des yeux (36, 45) et le bout du nez (30).
  const pts = (eyeL: number, nose: number, eyeR: number) => {
    const p = Array.from({ length: 68 }, () => ({ x: 50, y: 50 }));
    p[36] = { x: eyeL, y: 40 };
    p[45] = { x: eyeR, y: 40 };
    p[30] = { x: nose, y: 60 };
    return p;
  };
  it('de face ou de trois-quarts : pas de profil', () => {
    expect(isProfile(pts(20, 50, 80))).toBe(false);
    expect(isProfile(pts(20, 60, 80))).toBe(false); // trois-quarts : 40 contre 20
    expect(isProfile(pts(20, 72, 80))).toBe(false); // trois-quarts prononcé : 52 contre 8 (The Acolyte, LAST-1721)
  });
  it('nez sur le coin de l’œil, ou nettement au-delà : profil franc', () => {
    expect(isProfile(pts(20, 77, 80))).toBe(true); // 57 contre 3
    expect(isProfile(pts(20, 90, 80))).toBe(true); // nez au-delà de l'œil
  });
  it('de profil : ni nom probable ni ressemblants, seul un nom sûr passe', () => {
    const a = { id: 1, name: 'A', role: '' };
    const b = { id: 2, name: 'B', role: '' };
    const box = { x: 0, y: 0, width: 50, height: 50 };
    const refs = [{ person: a, descriptors: [Float32Array.from([0, 0, 0])] }, { person: b, descriptors: [Float32Array.from([1, 0, 0])] }];
    const [doubt] = matchFaces([{ box, descriptor: Float32Array.from([0.47, 0.33, 0]), profile: true }], refs);
    expect(doubt).toMatchObject({ person: null, likely: false, candidates: [], profile: true });
    const [sure] = matchFaces([{ box, descriptor: Float32Array.from([0.05, 0, 0]), profile: true }], refs);
    expect(sure!.person).toBe(a);
  });
});

describe('petits visages des plans larges (LAST-1717)', () => {
  it('découpe une image large en tuiles qui se chevauchent et couvrent tout', async () => {
    const { tiles } = await import('../src/faces/match');
    const t = tiles(1920, 800);
    expect(t.length).toBeGreaterThan(1);
    expect(Math.max(...t.map((b) => b.x + b.width))).toBe(1920);
    expect(Math.max(...t.map((b) => b.y + b.height))).toBe(800);
    expect(t[1]!.x).toBeLessThan(t[0]!.x + t[0]!.width); // chevauchement
    expect(tiles(640, 360)).toEqual([]); // petite image : pas de tuiles
  });
  it('reconnaît un même visage vu deux fois', async () => {
    const { overlapRatio } = await import('../src/faces/match');
    expect(overlapRatio({ x: 0, y: 0, width: 100, height: 100 }, { x: 10, y: 10, width: 60, height: 60 })).toBe(1);
    expect(overlapRatio({ x: 0, y: 0, width: 50, height: 50 }, { x: 100, y: 0, width: 50, height: 50 })).toBe(0);
  });
});

describe('faux visages du décor (LAST-1732)', () => {
  // 68 repères d'un vrai visage de trois-quarts (Carrie-Anne Moss dans The Acolyte), cadre du détecteur.
  const real = ([[838,154],[841,182],[843,207],[847,229],[855,254],[870,271],[891,284],[914,297],[944,306],[969,300],[983,293],[994,287],[1005,268],[1014,245],[1019,222],[1027,200],[1028,177],[882,132],[899,124],[916,122],[928,125],[942,130],[987,134],[996,131],[1008,130],[1020,133],[1024,142],[964,159],[966,175],[969,190],[969,204],[947,217],[956,220],[963,222],[970,220],[975,220],[902,152],[913,149],[925,150],[932,157],[926,160],[913,158],[980,160],[992,153],[1003,155],[1007,161],[1000,166],[989,162],[926,253],[940,245],[957,241],[963,243],[968,243],[978,251],[983,260],[972,258],[965,262],[956,262],[946,260],[936,258],[928,252],[949,249],[958,251],[966,253],[979,258],[965,252],[958,252],[950,252]] as [number, number][]).map(([x, y]) => ({ x, y }));
  const frame = { x: 846, y: 35, width: 165, height: 282 };
  it('un vrai visage passe', () => {
    expect(plausibleFace(real, frame)).toBe(true);
  });
  it('bouche au-dessus des yeux, ou traits écrasés : pas un visage', () => {
    const upside = real.map((p) => ({ x: p.x, y: 400 - p.y }));
    expect(plausibleFace(upside, frame)).toBe(false);
    const flat = real.map((p) => ({ x: p.x, y: 150 + (p.y - 150) * 0.2 }));
    expect(plausibleFace(flat, frame)).toBe(false);
    expect(plausibleFace(real.slice(0, 40), frame)).toBe(false);
  });
  it('détection hésitante que personne du casting n’explique : retirée ; un acteur reconnu reste', () => {
    const weak = UNNAMED_MIN_SCORE - 0.1;
    const out = matchFaces([
      { box: box(0), descriptor: v(0.6, 0.6, 0.6), score: weak },
      { box: box(100), descriptor: v(0.05, 0, 0), score: weak },
      { box: box(200), descriptor: v(0.6, 0.6, 0.6), score: 0.9 },
    ], refs);
    expect(out.map((m) => m.box.x)).toEqual([100, 200]);
    expect(out[0]!.person).not.toBeNull();
    expect(out[1]!.person).toBeNull();
  });
});
