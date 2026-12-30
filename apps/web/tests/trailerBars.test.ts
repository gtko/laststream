import { afterEach, describe, expect, it, vi } from 'vitest';
import { barShare, fillBars, zoomFor } from '../src/ui/trailerBars';

const W = 480;
const H = 360;

function frame(top: number, bottom: number, light = 180): Uint8ClampedArray {
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 45 + top; y < 315 - bottom; y++) px.fill(light, y * W * 4, (y + 1) * W * 4);
  return px;
}

describe('bandes noires d’une bande-annonce', () => {
  it('image large : la bande est mesurée dans la zone 16:9', () => {
    expect(barShare(frame(27, 27))).toBeCloseTo(0.1, 6);
  });

  it('haut sombre d’une scène de nuit : seule la bande commune au haut et au bas compte', () => {
    expect(barShare(frame(90, 0))).toBe(0);
  });

  it('image entièrement noire : sans avis', () => {
    expect(barShare(frame(0, 0, 0))).toBeNull();
  });

  it('zoom : la plus petite bande des images, rien sans bande, plafonné', () => {
    expect(zoomFor([0.1, null, 0.15])).toBeCloseTo(1.02 / 0.8, 6);
    expect(zoomFor([0, 0.13, 0.13])).toBe(1);
    expect(zoomFor([null, null, null])).toBe(1);
    expect(zoomFor([0.4])).toBe(1.4);
  });
});

describe('lecture des images de YouTube', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('images indisponibles : la vidéo garde son cadrage, et l’arrêt retire le réglage', async () => {
    vi.stubGlobal('Image', class { onerror?: () => void; set src(_: string) { queueMicrotask(() => this.onerror?.()); } });
    const iframe = document.createElement('iframe');
    const refit = vi.fn();
    const stop = fillBars(iframe, 'abc', refit);
    await vi.waitFor(() => expect(refit).toHaveBeenCalledTimes(1));
    expect(iframe.dataset.fill).toBe('1');
    stop();
    expect(iframe.dataset.fill).toBeUndefined();
  });
});
