// @vitest-environment jsdom
/* Images TMDB en deux temps (ui/imgProgressive.ts) : miniature floue d'abord, grande image ensuite. */
import { describe, expect, it } from 'vitest';
import { placeholderFor, progressive, startProgressive } from '../src/ui/imgProgressive';

const big = 'https://image.tmdb.org/t/p/w780/abc.jpg';

describe('imgProgressive', () => {
  it('miniature de 92 px pour une grande image TMDB, rien sinon', () => {
    expect(placeholderFor(big)).toBe('https://image.tmdb.org/t/p/w92/abc.jpg');
    expect(placeholderFor('https://image.tmdb.org/t/p/w92/abc.jpg')).toBe('');
    expect(placeholderFor('https://image.tmdb.org/t/p/w500/logo.png')).toBe('');
    expect(placeholderFor('/local.jpg')).toBe('');
  });

  it('pose la miniature en fond puis la retire au chargement', () => {
    const img = document.createElement('img');
    img.src = big;
    progressive(img);
    expect(img.classList.contains('lqip')).toBe(true);
    expect(img.style.backgroundImage).toContain('w92/abc.jpg');
    img.dispatchEvent(new Event('load'));
    expect(img.classList.contains('lqip')).toBe(false);
    expect(img.style.backgroundImage).toBe('');
  });

  it('suit les images ajoutées et celles dont l’adresse revient', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    startProgressive(root);
    root.innerHTML = '<div><img src="' + big + '"></div>';
    await Promise.resolve();
    const img = root.querySelector('img')!;
    expect(img.classList.contains('lqip')).toBe(true);
    img.dispatchEvent(new Event('error'));
    expect(img.classList.contains('lqip')).toBe(false);
    img.setAttribute('src', 'https://image.tmdb.org/t/p/w300/def.jpg');
    await Promise.resolve();
    expect(img.style.backgroundImage).toContain('w92/def.jpg');
  });
});
