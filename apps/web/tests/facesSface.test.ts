// « Qui est à l'écran ? » : alignement du visage pour SFace et distance combinée dlib + SFace.
import { describe, expect, it, vi } from 'vitest';

vi.mock('onnxruntime-web/wasm', () => ({ env: { wasm: {} }, InferenceSession: { create: vi.fn() }, Tensor: class {} }));
const { fivePoints, similarity } = await import('../src/faces/sface');
const { distance } = await import('../src/faces/match');

describe('alignement SFace', () => {
  it('cinq repères : centres des yeux, nez, coins de la bouche', () => {
    const p = Array.from({ length: 68 }, (_, i) => ({ x: i, y: 2 * i }));
    expect(fivePoints(p)).toEqual([{ x: 38.5, y: 77 }, { x: 44.5, y: 89 }, { x: 30, y: 60 }, { x: 48, y: 96 }, { x: 54, y: 108 }]);
  });

  it('retrouve une similitude connue (rotation 30°, échelle 2, translation)', () => {
    const src = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }, { x: 7, y: 3 }];
    const a = 2 * Math.cos(Math.PI / 6);
    const b = 2 * Math.sin(Math.PI / 6);
    const dst = src.map((p) => ({ x: a * p.x - b * p.y + 5, y: b * p.x + a * p.y - 3 }));
    const t = similarity(src, dst);
    expect(t.a).toBeCloseTo(a, 6);
    expect(t.b).toBeCloseTo(b, 6);
    expect(t.tx).toBeCloseTo(5, 6);
    expect(t.ty).toBeCloseTo(-3, 6);
  });
});

describe('distance combinée', () => {
  const unit = (n: number, i: number) => { const v = new Array(n).fill(0); v[i] = 1; return v; };
  const print = (dlib: number[], sface: number[]) => Float32Array.from([...dlib, ...sface]);

  it('deux empreintes de 256 valeurs : moyenne de dlib et de SFace ramené à la même échelle', () => {
    const a = print(new Array(128).fill(0), unit(128, 0));
    const b = print([0.4, ...new Array(127).fill(0)], unit(128, 1)); // dlib 0,4 ; SFace orthogonal (1 - cos = 1)
    expect(distance(a, b)).toBeCloseTo((0.4 + 0.942) / 2, 6);
    expect(distance(a, a)).toBeCloseTo(0, 6);
  });

  it('une empreinte sans SFace : dlib seul', () => {
    const a = print([0.3, ...new Array(127).fill(0)], unit(128, 0));
    const b = Float32Array.from(new Array(128).fill(0));
    expect(distance(a, b)).toBeCloseTo(0.3, 6);
  });
});
