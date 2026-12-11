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
