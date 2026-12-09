// Rétrospective de l'année (src/data/retro.ts, LAST-1691) : agrégations pures. Dates en heure locale, indépendantes du fuseau.
import { describe, expect, it } from 'vitest';
import { bestDaypart, bestMonth, bestWeekday, computeRetro, dropBulkWrites, glancedMovies, isRecapWindow, isRetroSeason, recapMonthFor, personaText, playsOfYear, retroDetailTargets, retroYearFor, type RetroPlay } from '../src/data/retro';
import type { TitleMeta } from '../src/data/stats';
import type { YearPlayDto } from '../src/data/userApi';

const at = (y: number, mo: number, d: number, h = 21, mi = 0): number => new Date(y, mo - 1, d, h, mi).getTime();
const film = (id: number, ts: number, minutes = 120, finished = true): RetroPlay => ({ key: `movie:${id}`, type: 'movie', id, season: 0, episode: 0, minutes, finished, at: ts });
const ep = (id: number, season: number, episode: number, ts: number, minutes = 45): RetroPlay => ({ key: `tv:${id}`, type: 'tv', id, season, episode, minutes, finished: true, at: ts });
const meta = (key: string, over: Partial<TitleMeta> = {}): TitleMeta => ({
  key, name: key, year: 2010, runtime: 0, episodeRuntime: 0, episodes: 0, genres: [], people: [], poster: '', ...over,
});

describe('année proposée', () => {
  it('décembre : l’année en cours ; janvier et le reste de l’année : la précédente', () => {
    expect(retroYearFor(at(2026, 12, 1))).toBe(2026);
    expect(retroYearFor(at(2027, 1, 15))).toBe(2026);
    expect(retroYearFor(at(2026, 6, 15))).toBe(2025);
  });
  it('mise en avant en décembre et janvier seulement', () => {
    expect(isRetroSeason(at(2026, 12, 1))).toBe(true);
    expect(isRetroSeason(at(2027, 1, 31))).toBe(true);
    expect(isRetroSeason(at(2027, 2, 1))).toBe(false);
  });
});

describe('playsOfYear', () => {
  it('garde l’année locale et convertit les secondes en minutes', () => {
    const dto = (iso: string, over: Partial<YearPlayDto> = {}): YearPlayDto => ({ type: 'movie', tmdbId: 1, season: 0, episode: 0, watchedSec: 5400, durationSec: 5400, finished: true, at: iso, ...over });
    const inYear = new Date(2026, 5, 1, 20).toISOString();
    const before = new Date(2025, 11, 31, 20).toISOString();
    const after = new Date(2027, 0, 1, 1).toISOString();
    const out = playsOfYear([dto(after), dto(inYear, { type: 'series', tmdbId: 9, season: 1, episode: 3 }), dto(before)], 2026);
    expect(out).toEqual([{ key: 'tv:9', type: 'tv', id: 9, season: 1, episode: 3, minutes: 90, finished: true, at: Date.parse(inYear) }]);
  });
});

describe('récap mensuel (LAST-1699)', () => {
  it('mois proposé : le précédent, décembre de l’année d’avant en janvier', () => {
    expect(recapMonthFor(at(2026, 12, 1))).toEqual({ year: 2026, month: 11 });
    expect(recapMonthFor(at(2027, 1, 3))).toEqual({ year: 2026, month: 12 });
  });
  it('mis en avant les 7 premiers jours du mois', () => {
    expect(isRecapWindow(at(2026, 12, 1))).toBe(true);
    expect(isRecapWindow(at(2026, 12, 7, 23))).toBe(true);
    expect(isRecapWindow(at(2026, 12, 8))).toBe(false);
  });
  it('playsOfYear avec un mois : ce mois seulement, à l’heure locale', () => {
    const dto = (d: Date, tmdbId: number): YearPlayDto => ({ type: 'movie', tmdbId, season: 0, episode: 0, watchedSec: 5400, durationSec: 5400, finished: true, at: d.toISOString() });
    const items = [dto(new Date(2026, 9, 31, 23, 30), 1), dto(new Date(2026, 10, 1, 0, 30), 2), dto(new Date(2026, 10, 30, 22), 3), dto(new Date(2026, 11, 1, 0, 10), 4)];
    expect(playsOfYear(items, 2026, 11).map((p) => p.id)).toEqual([2, 3]);
  });
  it('profil du mois : seuils adaptés (4 films suffisent pour « cinéphile »)', () => {
    const plays = [1, 2, 3, 4].map((id) => film(id, at(2026, 11, id * 3, 20)));
    expect(computeRetro({ plays, metas: new Map(), year: 2026, month: 11 })).toMatchObject({ month: 11, persona: { id: 'cinephile' } });
    expect(computeRetro({ plays, metas: new Map(), year: 2026 }).persona.id).not.toBe('cinephile');
  });
});

describe('films juste ouverts (LAST-1702)', () => {
  it('un film regardé moins de 10 minutes au total ne compte pas ; les épisodes courts restent', () => {
    const plays = [
      film(1, at(2026, 11, 2, 20), 6), // ouvert pour vérifier un passage
      film(2, at(2026, 11, 3, 20), 4), film(2, at(2026, 11, 4, 20), 7), // deux ouvertures : 11 min au total
      film(3, at(2026, 11, 5, 20), 0), // durée inconnue mais terminé
      film(4, at(2026, 11, 6, 20), 120),
      ep(10, 1, 1, at(2026, 11, 7, 20), 6),
    ];
    expect([...glancedMovies(plays)]).toEqual(['movie:1']);
    const r = computeRetro({ plays, metas: new Map(), year: 2026, month: 11 });
    expect(r.topMovies.map((t) => t.key).sort()).toEqual(['movie:2', 'movie:3', 'movie:4']);
    expect(r.topSeries.map((t) => t.key)).toEqual(['tv:10']);
    expect(r.totals.minutes).toBe(4 + 7 + 110 + 120 + 6);
  });
});

describe('dropBulkWrites (LAST-1698)', () => {
  it('écarte les rafales d’import et garde les vraies lectures, même enchaînées', () => {
    const t0 = at(2026, 10, 18, 14);
    const burst = Array.from({ length: 40 }, (_, i) => ep(50, 1, i + 1, t0 + i * 300));
    const real = [film(1, at(2026, 10, 17, 22)), ep(10, 1, 1, at(2026, 10, 18, 20)), ep(10, 1, 2, at(2026, 10, 18, 20, 45)), ep(10, 1, 3, at(2026, 10, 18, 21, 30))];
    const pair = [film(2, at(2026, 11, 2, 20)), film(3, at(2026, 11, 2, 20) + 30_000)];
    const out = dropBulkWrites([...real, ...burst, ...pair].sort((a, b) => a.at - b.at));
    expect(out.map((p) => p.key + p.episode)).toEqual(['movie:10', 'tv:101', 'tv:102', 'tv:103', 'movie:20', 'movie:30']);
  });
});

describe('computeRetro', () => {
  const plays = [
    film(1, at(2026, 1, 10), 130),
    film(2, at(2026, 3, 7, 23, 30), 100),
    film(1, at(2026, 1, 10), 10), // relecture du même film le même jour : un seul film compté
    ep(10, 1, 1, at(2026, 3, 14, 20)), ep(10, 1, 2, at(2026, 3, 14, 21)), ep(10, 1, 3, at(2026, 3, 14, 22)), ep(10, 1, 4, at(2026, 3, 14, 23)),
    ep(10, 1, 5, at(2026, 3, 15, 2, 47)),
    ep(11, 1, 1, at(2026, 6, 6, 15)),
  ].sort((a, b) => a.at - b.at);
  const metas = new Map<string, TitleMeta>([
    ['movie:1', meta('movie:1', { name: 'Le Film', genres: ['Drame'], people: [{ id: 7, name: 'Ana', role: 'cast' }], poster: '/f.jpg', year: 1994 })],
    ['movie:2', meta('movie:2', { name: 'Deux', genres: ['Comédie'] })],
    ['tv:10', meta('tv:10', { name: 'La Série', genres: ['Drame', 'Crime'], people: [{ id: 7, name: 'Ana', role: 'cast' }, { id: 8, name: 'Réal', role: 'creator' }] })],
  ]);
  const r = computeRetro({ plays, metas, year: 2026 });

  it('totaux : minutes, films distincts, épisodes, jours', () => {
    expect(r.empty).toBe(false);
    expect(r.totals.minutes).toBe(130 + 100 + 10 + 6 * 45);
    expect(r.totals.movies).toBe(2);
    expect(r.totals.episodes).toBe(6);
    expect(r.totals.series).toBe(2);
    expect(r.totals.days).toBe(5);
  });

  it('classements : films, séries, genres pondérés par minutes, acteurs seulement', () => {
    expect(r.topMovies.map((t) => t.name)).toEqual(['Le Film', 'Deux']);
    expect(r.topMovies[0]!.minutes).toBe(140);
    expect(r.topSeries[0]).toMatchObject({ name: 'La Série', count: 5, minutes: 225 });
    expect(r.topSeries[1]!.name).toBeNull(); // fiche absente
    expect(r.genres.map((g) => g.name)).toEqual(['Drame', 'Crime', 'Comédie']);
    expect(r.people).toEqual([{ id: 7, name: 'Ana', minutes: 365, titles: 2 }]);
  });

  it('records : binge, jour record, séance la plus tardive, mois, premier titre', () => {
    expect(r.binge).toMatchObject({ key: 'tv:10', episodes: 4, name: 'La Série' });
    expect(r.binge?.list).toEqual([1, 2, 3, 4].map((episode) => ({ season: 1, episode })));
    expect(r.recordDay).toEqual({ day: '2026-03-14', minutes: 180, titles: 1 });
    expect(r.lateNight?.at).toBe(at(2026, 3, 15, 2, 47));
    expect(bestMonth(r)).toBe(2);
    expect(bestWeekday(r)).toBe(5); // samedi
    expect(bestDaypart(r)).toBe(2); // soirée
    expect(r.firstPlay?.name).toBe('Le Film');
  });

  it('année vide', () => {
    const e = computeRetro({ plays: [], metas: new Map(), year: 2026 });
    expect(e.empty).toBe(true);
    expect(e.persona.id).toBe('curious');
    expect(bestMonth(e)).toBe(-1);
  });

  it('durée inconnue : durée TMDB, sinon estimation ; lecture non terminée sans durée ignorée', () => {
    const p = [film(1, at(2026, 2, 1), 0), film(3, at(2026, 2, 2), 0), film(4, at(2026, 2, 3), 0, false)];
    const x = computeRetro({ plays: p, metas: new Map([['movie:1', meta('movie:1', { runtime: 95 })]]), year: 2026 });
    expect(x.totals.minutes).toBe(95 + 110);
    expect(x.totals.estimatedShare).toBeCloseTo(110 / 205);
  });
});

describe('profil cinéphile', () => {
  it('oiseau de nuit quand la nuit dépasse 30 %', () => {
    const r = computeRetro({ plays: [film(1, at(2026, 2, 1, 1)), film(2, at(2026, 2, 2, 20))], metas: new Map(), year: 2026 });
    expect(r.persona.id).toBe('night');
  });
  it('marathon dès 6 épisodes d’une série le même jour', () => {
    const p = Array.from({ length: 6 }, (_, i) => ep(5, 1, i + 1, at(2026, 4, 4, 14 + i)));
    expect(computeRetro({ plays: p, metas: new Map(), year: 2026 }).persona.id).toBe('marathon');
  });
  it('fan d’un genre dominant', () => {
    const p = [film(1, at(2026, 2, 3, 20)), film(2, at(2026, 2, 4, 20))];
    const m = new Map([['movie:1', meta('movie:1', { genres: ['Horreur'] })], ['movie:2', meta('movie:2', { genres: ['Horreur', 'Thriller'] })]]);
    const r = computeRetro({ plays: p, metas: m, year: 2026 });
    expect(r.persona).toEqual({ id: 'loyal', genre: 'Horreur' });
    expect(personaText(r.persona).name).toContain('Horreur');
  });
});

describe('retroDetailTargets', () => {
  it('titres les plus regardés d’abord, sans doublon, bornés', () => {
    const p = [film(1, at(2026, 1, 1), 60), ep(2, 1, 1, at(2026, 1, 2), 50), ep(2, 1, 2, at(2026, 1, 3), 50), film(3, at(2026, 1, 4), 30)];
    expect(retroDetailTargets(p, 2).map((t) => t.key)).toEqual(['tv:2', 'movie:1']);
  });
});
