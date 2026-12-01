import { describe, expect, it } from 'vitest';
import { computeTaste, genreKeys, ratingWeight } from '../src/data/taste';

describe('carte du goût', () => {
  it('ramène les genres TMDB films et séries aux genres de la carte', () => {
    expect(genreKeys([878, 10765, 18, 99999])).toEqual(['scifi', 'fantasy', 'drama']);
    expect(genreKeys([10759])).toEqual(['action', 'adventure']);
  });

  it('pèse les notes : 5 étoiles très positif, 2 étoiles négatif', () => {
    expect(ratingWeight(5)).toBe(3);
    expect(ratingWeight(4)).toBe(2);
    expect(ratingWeight(3)).toBe(0.5);
    expect(ratingWeight(1.5)).toBe(-2);
  });

  it('classe les genres aimés, les genres évités et propose des voisins peu explorés', () => {
    const map = computeTaste([
      { genres: [878], weight: 3 },
      { genres: [878, 12], weight: 2 },
      { genres: [53], weight: 1 },
      { genres: [10749], weight: -2 },
      { genres: [], weight: 5 },
    ]);
    expect(map.titles).toBe(4);
    expect(map.liked.map((e) => e.key)).toEqual(['scifi', 'adventure', 'thriller']);
    expect(map.liked.reduce((n, e) => n + e.share, 0)).toBeCloseTo(1);
    expect(map.avoided.map((e) => e.key)).toEqual(['romance']);
    const near = map.nearby.map((n) => n.key);
    expect(near[0]).toBe('fantasy'); // premier voisin de la science-fiction
    expect(near).not.toContain('romance');
    expect(near).not.toContain('scifi');
    expect(map.nearby.every((n) => ['scifi', 'adventure', 'thriller'].includes(n.from))).toBe(true);
  });

  it('sans signal : carte vide', () => {
    expect(computeTaste([])).toEqual({ liked: [], avoided: [], nearby: [], titles: 0 });
  });
});
