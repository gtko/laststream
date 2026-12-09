// Personnages dessinés ou numériques (LAST-1719) : calculs purs (têtes, empreintes, verdict).
import { describe, expect, it } from 'vitest';
import { charLikeness, EMB_DIM, headSquare, parseHeads, pooled, rankChars, rgbaToChw, unit, verdict } from '../src/faces/charModel';

describe('charModel', () => {
  it('pixels RGBA en plans séparés, centrés-réduits pour DINOv2', () => {
    const px = [255, 0, 0, 255, 0, 255, 0, 255];
    const raw = rgbaToChw(px, 2, 1, false);
    expect(Array.from(raw)).toEqual([1, 0, 0, 1, 0, 0]);
    const norm = rgbaToChw(px, 2, 1, true);
    expect(norm[0]).toBeCloseTo((1 - 0.485) / 0.229, 4);
  });

  it('empreinte : CLS puis moyenne des morceaux, norme 1', () => {
    const hidden = new Float32Array(3 * 384);
    hidden[0] = 1;
    hidden[384 + 1] = 2;
    hidden[2 * 384 + 1] = 4;
    const v = pooled(hidden, 3);
    expect(v.length).toBe(EMB_DIM);
    expect(Math.hypot(...v)).toBeCloseTo(1, 5);
    expect(v[384 + 1]! / v[0]!).toBeCloseTo(3, 5);
  });

  it('sortie du détecteur : seuil, coordonnées de l’image d’origine, doublons retirés', () => {
    const n = 3;
    // [cx…][cy…][w…][h…][score…]
    const out = [100, 102, 300, 100, 100, 300, 40, 40, 40, 40, 40, 40, 0.9, 0.8, 0.1];
    const boxes = parseHeads(out, n, 0.5);
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toMatchObject({ x: 160, y: 160, width: 80, height: 80, score: 0.9 });
  });

  it('carré élargi autour d’une tête, rogné au bord', () => {
    expect(headSquare({ x: 0, y: 10, width: 40, height: 20 }, 100, 100)).toEqual({ x: 0, y: 0, width: 45, height: 45 });
  });

  it('nom seulement avec une marge nette ; probable entre 0,04 et 0,08', () => {
    const a = unit(new Float32Array([1, 0, 0]));
    const refs = [{ key: 'a', prints: [unit(new Float32Array([1, 0.1, 0]))] }, { key: 'b', prints: [unit(new Float32Array([0, 1, 0]))] }];
    const ranked = rankChars(a, refs);
    expect(ranked[0]!.key).toBe('a');
    expect(verdict(ranked)).toMatchObject({ key: 'a', likely: false });
    expect(verdict([{ key: 'a', score: 0.7 }, { key: 'b', score: 0.65 }])).toMatchObject({ key: 'a', likely: true });
    expect(verdict([{ key: 'a', score: 0.7 }, { key: 'b', score: 0.68 }]).key).toBeNull();
    expect(verdict([{ key: 'a', score: 0.45 }, { key: 'b', score: 0.1 }]).key).toBeNull();
    expect(charLikeness(0.85)).toBe(100);
    expect(charLikeness(0.3)).toBe(0);
  });
});
