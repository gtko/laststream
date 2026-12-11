// Logos de titre noirs sur fond sombre (ex. « Jour noir ») : mesure de la luminance et classe à poser.
import { describe, expect, it } from 'vitest';
import { opaqueLuminance, probeUrl, toneOf } from '../src/ui/logoContrast';

const px = (...rgba: number[][]) => Uint8ClampedArray.from(rgba.flat());

describe('logoContrast', () => {
  it('logo noir sur fond transparent : sombre, les pixels transparents ne comptent pas', () => {
    const lum = opaqueLuminance(px([0, 0, 0, 255], [10, 10, 10, 255], [255, 255, 255, 0], [255, 255, 255, 40]));
    expect(lum).toBeLessThan(0.05);
    expect(toneOf(lum)).toBe('dark');
  });
  it('logo blanc ou clair : inchangé', () => {
    expect(toneOf(opaqueLuminance(px([255, 255, 255, 255], [240, 200, 60, 255])))).toBeNull();
  });
  it('logo coloré sombre (bleu nuit, rouge sang) : halo', () => {
    expect(toneOf(opaqueLuminance(px([180, 20, 20, 255], [120, 90, 160, 255])))).toBe('dim');
  });
  it('image entièrement transparente : rien', () => {
    expect(opaqueLuminance(px([0, 0, 0, 0]))).toBeNull();
    expect(toneOf(null)).toBeNull();
  });
  it('mesure faite sur une petite taille TMDB', () => {
    expect(probeUrl('https://image.tmdb.org/t/p/w780/abc.png')).toBe('https://image.tmdb.org/t/p/w185/abc.png');
    expect(probeUrl('https://image.tmdb.org/t/p/original/abc.png')).toBe('https://image.tmdb.org/t/p/w185/abc.png');
    expect(probeUrl('https://exemple.org/logo.png')).toBe('https://exemple.org/logo.png');
  });
});

describe('logoContrast dans la page', () => {
  it('pose logo-dark / logo-dim / rien selon le logo chargé, mesure une fois par adresse, ignore le reste', async () => {
    const { vi } = await import('vitest');
    const { initLogoContrast } = await import('../src/ui/logoContrast');
    const pixels: Record<string, number[]> = { 'noir.png': [0, 0, 0, 255], 'sang.png': [200, 40, 40, 255], 'blanc.png': [255, 255, 255, 255] };
    let current = '';
    const probes: string[] = [];
    class FakeImage {
      crossOrigin = ''; decoding = ''; naturalWidth = 200; naturalHeight = 100;
      onload: (() => void) | null = null; onerror: (() => void) | null = null;
      set src(v: string) {
        probes.push(v);
        queueMicrotask(() => {
          if (v.includes('casse')) { this.onerror?.(); return; }
          current = Object.keys(pixels).find((k) => v.endsWith(k)) || '';
          this.onload?.();
        });
      }
    }
    vi.stubGlobal('Image', FakeImage);
    const ctx = { drawImage: () => {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: Uint8ClampedArray.from(Array.from({ length: w * h }, () => pixels[current] || [0, 0, 0, 0]).flat()) }) };
    const getCtx = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ctx) as never);
    initLogoContrast();
    const mk = (src: string, cls = 'logo-img') => {
      const img = document.createElement('img');
      img.className = cls; img.setAttribute('src', 'https://image.tmdb.org/t/p/w780/' + src);
      document.body.appendChild(img);
      img.dispatchEvent(new Event('load'));
      return img;
    };
    const dark = mk('noir.png');
    const dim = mk('sang.png');
    const light = mk('blanc.png');
    const broken = mk('casse.png');
    const other = mk('noir.png', 'avatar');
    await new Promise((r) => setTimeout(r, 0));
    expect(dark.classList.contains('logo-dark')).toBe(true);
    expect(dim.classList.contains('logo-dim')).toBe(true);
    expect(light.className).toBe('logo-img');
    expect(broken.className).toBe('logo-img');
    expect(other.className).toBe('avatar');
    dark.dispatchEvent(new Event('load')); // même logo rechargé : pas de seconde mesure
    const again = mk('noir.png'); // autre élément, même adresse : résultat gardé
    await new Promise((r) => setTimeout(r, 0));
    expect(again.classList.contains('logo-dark')).toBe(true);
    expect(probes.filter((p) => p.endsWith('noir.png'))).toEqual(['https://image.tmdb.org/t/p/w185/noir.png']);
    getCtx.mockImplementation((() => null) as never); // pas de canevas 2D : logo laissé tel quel
    const noCtx = mk('autre.png');
    await new Promise((r) => setTimeout(r, 0));
    expect(noCtx.className).toBe('logo-img');
    getCtx.mockRestore();
    vi.unstubAllGlobals();
  });
});
