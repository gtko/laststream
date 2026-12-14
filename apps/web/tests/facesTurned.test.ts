// Têtes à l'envers : empreinte du visage retourné seulement s'il est plus net retourné que droit.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { upsideDownPrint } from '../src/faces/turned';

/** Contexte 2D factice : retient si l'image a été retournée (jsdom ne dessine pas). */
const turnedCanvases = new WeakSet<HTMLCanvasElement>();
function fakeContext(withCtx = true) {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    if (!withCtx) return null;
    return { canvas: this, translate: vi.fn(), rotate(this: { canvas: HTMLCanvasElement }) { turnedCanvases.add(this.canvas); }, drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
  } as typeof HTMLCanvasElement.prototype.getContext);
}
afterEach(() => vi.restoreAllMocks());

const face = (score: number, x = 100, y = 100, size = 80) => ({ detection: { score, box: { x, y, width: size, height: size, area: size * size } } });
const frame = () => Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
/** Détecteur factice : visages rendus selon que le recadrage est retourné ou droit. */
function deps(onTurned: ReturnType<typeof face>[], onStraight: ReturnType<typeof face>[]) {
  const print = vi.fn(async (_c: HTMLCanvasElement, _f: ReturnType<typeof face>) => new Float32Array([1, 2, 3]));
  return {
    print,
    detect: vi.fn(async (c: HTMLCanvasElement) => (turnedCanvases.has(c) ? onTurned : onStraight)),
    breathe: vi.fn(async () => {}),
  };
}

describe('tête à l’envers', () => {
  it('plus nette retournée : empreinte du plus grand visage retourné', async () => {
    fakeContext();
    const small = face(0.99, 0, 0, 40), big = face(0.98, 10, 10, 90);
    const d = deps([small, big], [face(0.6)]);
    const out = await upsideDownPrint(frame(), face(0.9), d);
    expect(out).toEqual(new Float32Array([1, 2, 3]));
    expect(d.print).toHaveBeenCalledTimes(1);
    expect(d.print.mock.calls[0]![1]).toBe(big);
    expect(turnedCanvases.has(d.print.mock.calls[0]![0])).toBe(true);
    expect(d.breathe).toHaveBeenCalled();
  });

  it('retournée sans visage droit dans le recadrage : empreinte retournée', async () => {
    fakeContext();
    const d = deps([face(0.7)], []);
    expect(await upsideDownPrint(frame(), face(0.9), d)).not.toBeNull();
  });

  it('visage droit (plus net droit, ou à égalité) : rien d’ajouté', async () => {
    fakeContext();
    expect(await upsideDownPrint(frame(), face(0.9), deps([face(0.8)], [face(0.95)]))).toBeNull();
    expect(await upsideDownPrint(frame(), face(0.9), deps([face(0.93)], [face(0.93)]))).toBeNull();
  });

  it('rien trouvé retourné : rien, sans chercher droit', async () => {
    fakeContext();
    const d = deps([], [face(0.9)]);
    expect(await upsideDownPrint(frame(), face(0.9), d)).toBeNull();
    expect(d.detect).toHaveBeenCalledTimes(1);
  });

  it('recadrage trop petit ou canvas indisponible : rien', async () => {
    fakeContext();
    const d = deps([face(0.99)], []);
    expect(await upsideDownPrint(Object.assign(document.createElement('canvas'), { width: 30, height: 30 }), face(0.9, 0, 0, 20), d)).toBeNull();
    expect(d.detect).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    fakeContext(false);
    expect(await upsideDownPrint(frame(), face(0.9), d)).toBeNull();
  });

  it('recadrage borné à l’image, marge autour du visage', async () => {
    fakeContext();
    const d = deps([face(0.99)], []);
    await upsideDownPrint(frame(), face(0.9, 600, 5, 80), d);
    const c = d.detect.mock.calls[0]![0];
    expect(c.width).toBe(640 - Math.floor(600 - 36));
    expect(c.height).toBe(Math.ceil(5 + 80 + 36));
  });
});
