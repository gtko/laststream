// Scènes cultes (LAST-1728) : tirage des 10 du jour, scènes vues, fenêtre de lecture, résolution TMDB et moment exact.
// Aucun réseau : tmdb() et postLt() sont simulés.
import { beforeEach, describe, expect, it, vi } from 'vitest';

let tmdbHandler: (path: string, params: Record<string, unknown>) => unknown = () => ({});
let quoteHandler: (body: Record<string, unknown>) => unknown = () => ({});
const quoteCalls: Array<Record<string, unknown>> = [];
vi.mock('../src/data/lt', () => ({
  tmdb: vi.fn(async (path: string, params: Record<string, unknown> = {}) => tmdbHandler(path, params)),
  postLt: vi.fn(async (_path: string, body: Record<string, unknown>) => { quoteCalls.push(body); return quoteHandler(body); }),
}));

import {
  DAILY_COUNT, SCENES, SEEN_TTL_MS, clipKeys, dailyPick, dayKey, filmOf, filmOfSearch, locateScene, markSceneSeen, sceneQueries, officialClips, resetSceneCaches,
  resolveScene, sceneLine, sceneWindow, scenesOfMood, seededShuffle, seenScenes, type SceneDef,
} from '../src/data/scenes';

const NOW = new Date('2026-12-09T10:00:00').getTime();
const def = (id: string, moods: SceneDef['moods'], extra: Partial<SceneDef> = {}): SceneDef => ({ id, imdb: 'tt00000' + id.length, year: 2000, q: 'Line ' + id, moods, ...extra });

beforeEach(() => {
  localStorage.clear();
  resetSceneCaches();
  quoteCalls.length = 0;
  tmdbHandler = () => ({});
  quoteHandler = () => ({});
});

describe('catalogue', () => {
  it('identifiants uniques, IMDb valides, au moins une humeur et assez de scènes sans révélation pour 10 par jour', () => {
    expect(new Set(SCENES.map((s) => s.id)).size).toBe(SCENES.length);
    for (const s of SCENES) {
      expect(s.imdb).toMatch(/^tt\d{7,8}$/);
      expect(s.moods.length).toBeGreaterThan(0);
      expect(s.fr || s.en).toBeTruthy();
      expect(s.year).toBeGreaterThan(1900);
    }
    expect(SCENES.length).toBeGreaterThanOrEqual(150);
    expect(SCENES.filter((s) => !s.spoiler).length).toBeGreaterThan(DAILY_COUNT * 2);
  });
});

describe('sceneLine', () => {
  it('français : traduction, sinon la réplique originale ; autres langues : anglais, sinon l’originale', () => {
    const en = def('a', ['rire'], { q: 'Hello there', fr: 'Bonjour' });
    const fr = def('b', ['rire'], { q: 'Bonjour toi', en: 'Hello you' });
    expect(sceneLine(en, 'fr')).toBe('Bonjour');
    expect(sceneLine(fr, 'fr')).toBe('Bonjour toi');
    expect(sceneLine(en, 'de')).toBe('Hello there');
    expect(sceneLine(fr, 'en')).toBe('Hello you');
  });
});

describe('tirage du jour', () => {
  it('jour local AAAA-MM-JJ', () => {
    expect(dayKey(NOW)).toBe('2026-12-09');
  });

  it('mélange déterministe : même graine, même ordre ; autre graine, autre ordre ; aucun élément perdu', () => {
    const list = Array.from({ length: 30 }, (_, i) => i);
    expect(seededShuffle(list, 'x')).toEqual(seededShuffle(list, 'x'));
    expect(seededShuffle(list, 'x')).not.toEqual(seededShuffle(list, 'y'));
    expect(seededShuffle(list, 'x').slice().sort((a, b) => a - b)).toEqual(list);
  });

  it('10 scènes stables sur la journée, jamais de révélation', () => {
    const a = dailyPick(SCENES, '2026-12-09:p1', {});
    expect(a).toHaveLength(DAILY_COUNT);
    expect(dailyPick(SCENES, '2026-12-09:p1', {}).map((s) => s.id)).toEqual(a.map((s) => s.id));
    expect(a.some((s) => s.spoiler)).toBe(false);
    expect(new Set(a.map((s) => s.id)).size).toBe(DAILY_COUNT);
  });

  it('les scènes vues passent après les autres, les moins récemment vues d’abord', () => {
    const list = [def('a', ['rire']), def('b', ['frissons']), def('c', ['epique']), def('d', ['emotion'])];
    const out = dailyPick(list, 's', { a: NOW - 1000, b: NOW - 5000 }, 4).map((s) => s.id);
    expect(out.slice(0, 2).sort()).toEqual(['c', 'd']);
    expect(out.slice(2)).toEqual(['b', 'a']);
  });

  it('évite deux scènes d’affilée de la même humeur quand c’est possible', () => {
    const list = [def('a', ['rire']), def('b', ['rire']), def('c', ['rire']), def('d', ['frissons']), def('e', ['frissons']), def('f', ['epique'])];
    for (const seed of ['1', '2', '3', '4', '5']) {
      const out = dailyPick(list, seed, {}, 6);
      const repeats = out.filter((s, i) => i > 0 && s.moods[0] === out[i - 1]?.moods[0]).length;
      expect(repeats).toBe(0);
    }
  });

  it('rangée d’une humeur : seulement cette humeur', () => {
    const out = scenesOfMood(SCENES, 'rire', 'x');
    expect(out.length).toBeGreaterThan(3);
    expect(out.every((s) => s.moods.includes('rire'))).toBe(true);
  });
});

describe('scènes vues', () => {
  it('enregistrées, puis oubliées après 30 jours ; mémoire illisible = rien de vu', () => {
    markSceneSeen('jaws-boat', NOW);
    expect(seenScenes(NOW)).toEqual({ 'jaws-boat': NOW });
    expect(seenScenes(NOW + SEEN_TTL_MS + 1)).toEqual({});
    localStorage.setItem('laststream.scenes.seen', '{abîmé');
    expect(seenScenes(NOW)).toEqual({});
    localStorage.setItem('laststream.scenes.seen', JSON.stringify({ a: 'hier', b: NOW }));
    expect(seenScenes(NOW)).toEqual({ b: NOW });
  });
});

describe('sceneWindow', () => {
  it('25 s avant la réplique et 35 s après par défaut, jamais avant 0', () => {
    expect(sceneWindow({}, 600)).toEqual({ start: 575, stop: 635 });
    expect(sceneWindow({ before: 10, after: 20 }, 100.4)).toEqual({ start: 90, stop: 120 });
    expect(sceneWindow({}, 5)).toEqual({ start: 0, stop: 40 });
  });
});

describe('résolution TMDB', () => {
  const jaws = SCENES.find((s) => s.id === 'jaws-boat') as SceneDef;
  const found = { movie_results: [{ id: 578, title: 'Les Dents de la mer', release_date: '1975-06-20', backdrop_path: '/b.jpg', poster_path: '/p.jpg', overview: 'Un requin.' }] };

  it('film attendu : fiche ; autre année (identifiant IMDb erroné) ou rien : null', () => {
    expect(filmOf(jaws, found)).toMatchObject({ tmdbId: 578, title: 'Les Dents de la mer', year: '1975', backdropPath: '/b.jpg' });
    expect(filmOf(jaws, { movie_results: [{ id: 1, title: 'Autre', release_date: '2012-01-01' }] })).toBeNull();
    expect(filmOf(jaws, { movie_results: [] })).toBeNull();
    expect(filmOf(jaws, null)).toBeNull();
  });

  it('resolveScene interroge TMDB par l’identifiant IMDb, une seule fois par session', async () => {
    const calls: string[] = [];
    tmdbHandler = (path, params) => { calls.push(path + '?' + String(params.external_source)); return found; };
    const a = await resolveScene(jaws);
    const b = await resolveScene(jaws);
    expect(a?.tmdbId).toBe(578);
    expect(b).toBe(a);
    expect(calls).toEqual(['find/tt0073195?imdb_id']);
  });

  it('identifiant IMDb qui ne mène pas au film : secours par le titre original et l’année (search/movie)', async () => {
    const def2: SceneDef = { id: 'wrong-id', imdb: 'tt9999999', year: 1979, t: 'Alien', q: 'Perfect organism.', fr: 'Organisme parfait.', moods: ['frissons'] };
    const calls: string[] = [];
    tmdbHandler = (path, params) => {
      calls.push(path + (params.query ? '?' + String(params.query) + '&' + String(params.primary_release_year) : ''));
      if (path.startsWith('find/')) return { movie_results: [{ id: 5, title: 'Autre', release_date: '2015-01-01' }] };
      return { results: [{ id: 6, title: 'Alien, le remake', release_date: '2030-01-01' }, { id: 348, title: 'Alien', release_date: '1979-05-25', backdrop_path: '/a.jpg' }] };
    };
    expect((await resolveScene(def2))?.tmdbId).toBe(348);
    expect(calls).toEqual(['find/tt9999999', 'search/movie?Alien&1979']);
    expect(filmOfSearch(def2, null)).toBeNull();
    expect(filmOfSearch(def2, { results: [{ id: 1, release_date: '1990-01-01' }] })).toBeNull();
    // Sans titre de secours : null.
    resetSceneCaches();
    expect(await resolveScene({ ...def2, t: undefined })).toBeNull();
  });

  it('locateScene : moment rendu seulement s’il s’agit bien du film ; réplique et langue originales envoyées', async () => {
    tmdbHandler = () => found;
    const film = await resolveScene(jaws);
    if (!film) throw new Error('film non résolu');
    quoteHandler = () => ({ item: { id: 578 }, at: 4012.5 });
    expect(await locateScene(film)).toBe(4012.5);
    expect(quoteCalls[0]).toEqual({ query: jaws.q, language: 'en-US', candidates: [{ id: 578, type: 'movie' }] });
    resetSceneCaches();
    quoteHandler = () => ({ item: { id: 999 }, at: 12 });
    expect(await locateScene(film)).toBeNull();
    resetSceneCaches();
    quoteHandler = () => ({});
    expect(await locateScene(film)).toBeNull();
  });

  it('réplique introuvable en version originale : sa traduction est cherchée dans les sous-titres de sa langue', async () => {
    tmdbHandler = () => found;
    const film = await resolveScene(jaws);
    if (!film) throw new Error('film non résolu');
    quoteCalls.length = 0;
    quoteHandler = (body) => (body.language === 'fr-FR' ? { item: { id: 578 }, at: 1669 } : {});
    expect(await locateScene(film)).toBe(1669);
    expect(quoteCalls.map((c) => c.language)).toEqual(['en-US', 'fr-FR']);
    expect(sceneQueries({ q: 'Ogres are like onions.', fr: 'Les ogres, c’est comme les oignons.' })).toEqual([
      { query: 'Ogres are like onions.', language: 'en-US' }, { query: 'Les ogres, c’est comme les oignons.', language: 'fr-FR' }]);
    expect(sceneQueries({ q: 'Le cri de la blanquette', en: 'The blanquette' })).toEqual([
      { query: 'Le cri de la blanquette', language: 'fr-FR' }, { query: 'The blanquette', language: 'en-US' }]);
    expect(sceneQueries({ q: 'Hi' })).toHaveLength(1);
  });

  it('film français : sous-titres cherchés en français', async () => {
    const oss = SCENES.find((s) => s.id === 'oss-blanquette') as SceneDef;
    tmdbHandler = () => ({ movie_results: [{ id: 15152, title: 'OSS 117', release_date: '2006-04-19' }] });
    const film = await resolveScene(oss);
    if (!film) throw new Error('film non résolu');
    await locateScene(film);
    expect(quoteCalls[0]?.language).toBe('fr-FR');
  });
});

describe('extraits officiels', () => {
  it('clipKeys : YouTube, type Clip, clé valide, officiels d’abord', () => {
    const json = { results: [
      { site: 'YouTube', type: 'Trailer', key: 'aaaaaaaaaaa' },
      { site: 'YouTube', type: 'Clip', key: 'bbbbbbbbbbb', official: false },
      { site: 'Vimeo', type: 'Clip', key: 'ccccccccccc' },
      { site: 'YouTube', type: 'Clip', key: 'ddddddddddd', official: true },
      { site: 'YouTube', type: 'Clip', key: 'mauvaise clé' },
    ] };
    expect(clipKeys(json)).toEqual(['ddddddddddd', 'bbbbbbbbbbb']);
    expect(clipKeys(null)).toEqual([]);
  });

  it('officialClips : vide en cas d’échec', async () => {
    tmdbHandler = () => { throw new Error('réseau'); };
    expect(await officialClips({ def: SCENES[0] as SceneDef, tmdbId: 1, title: '', year: '', backdropPath: '', posterPath: '', overview: '' }, 'fr')).toEqual([]);
  });
});
