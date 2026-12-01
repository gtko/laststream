import { describe, expect, it } from 'vitest';
import { summarize } from '../src/data/ratingSummary';

describe('summarize (note d’ensemble)', () => {
  it('ramène chaque source sur 100 et fait la moyenne, TMDB et Trakt pour moitié', () => {
    const s = summarize({ imdb: 8, rottentomatoes: 90, letterboxd: 4, tmdb: 70, trakt: 70 });
    // (80 + 90 + 80 + 0,5×70 + 0,5×70) / 4 = 80
    expect(s).toMatchObject({ score: 8, sources: 5, label: 'Excellent', tone: 'hi' });
    expect(s?.keys).toEqual(['imdb', 'rottentomatoes', 'letterboxd', 'tmdb', 'trakt']);
  });

  it('ignore les notes absentes ou nulles', () => {
    expect(summarize({ imdb: 6.5, rottentomatoes: null, metacritic: 0 })).toMatchObject({ score: 6.5, sources: 1, label: 'Bien', tone: 'mid' });
  });

  it('repli sur la note TMDB du catalogue, sinon null', () => {
    expect(summarize({}, 42)).toMatchObject({ score: 4.2, sources: 1, label: 'Décevant', tone: 'lo' });
    expect(summarize(null)).toBeNull();
    expect(summarize({ tmdb: 75 }, 42)?.score).toBe(7.5);
  });
});
