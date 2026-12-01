import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { discoverParams, isoWeek, recipeOf } from '../src/lt/editorial.js';
import { fakeLookup, fullToken, json, mockUpstream, type MockUpstream, startApp, type RunningApp, tokenFor, KEYS } from './lt-harness.js';

const OPENROUTER = 'https://openrouter.ai/api/v1/chat/completions';
const NOW = Date.UTC(2026, 11, 1, 12); // mardi 1er décembre 2026

describe('lt/editorial : recettes', () => {
  it('calcule la semaine ISO', () => {
    expect(isoWeek(NOW)).toBe('2026-W49');
    expect(isoWeek(Date.UTC(2027, 0, 1))).toBe('2026-W53');
    expect(isoWeek(Date.UTC(2027, 0, 4))).toBe('2027-W01');
  });

  it('traduit une recette en paramètres discover (genres, période, pays, ton, durée)', () => {
    const r = recipeOf({ t: 'Les pépites coréennes', p: 'Ce que Séoul a fait de mieux, loin des radars.', k: 'movie', g: ['thriller', 'inconnu'], y1: 2015, y2: 2010, c: 'KR', l: 'ko', m: 'gem', r: 90 }, NOW);
    expect(r).not.toBeNull();
    const p = discoverParams(r!, [12]);
    expect(p).toMatchObject({
      with_genres: '53',
      'primary_release_date.gte': '2010-01-01',
      'primary_release_date.lte': '2015-12-31',
      with_origin_country: 'KR',
      with_original_language: 'ko',
      sort_by: 'vote_average.desc',
      'vote_count.lte': '1500',
      'with_runtime.lte': '90',
      'with_runtime.gte': '60',
      with_keywords: '12',
      include_adult: 'false',
    });
  });

  it('séries : genres TV, dates de première diffusion, bruit exclu, pas de durée', () => {
    const r = recipeOf({ t: 'À finir en un week-end', p: 'Des séries courtes et addictives.', k: 'tv', g: ['scifi'], y1: 2020, r: 90 }, NOW);
    const p = discoverParams(r!, []);
    expect(p.with_genres).toBe('10765');
    expect(p['first_air_date.gte']).toBe('2020-01-01');
    expect(p.without_genres).toBe('10763,10764,10767');
    expect(p['with_runtime.lte']).toBeUndefined();
  });

  it('écarte une recette sans texte ou sans aucun critère, nettoie les textes', () => {
    expect(recipeOf({ t: '', p: 'x', k: 'movie', g: ['drama'] }, NOW)).toBeNull();
    expect(recipeOf({ t: 'Populaires', p: 'Les films populaires.', k: 'movie' }, NOW)).toBeNull();
    expect(recipeOf({ t: 'Futur', p: 'x', k: 'movie', y1: 2099 }, NOW)).toBeNull();
    const r = recipeOf({ t: '<b>**Frissons**</b>', p: 'Pour <script>x</script>ne pas dormir', k: 'movie', g: ['horror'] }, NOW);
    expect(r?.title).toBe('Frissons');
    expect(r?.pitch).toBe('Pour xne pas dormir');
  });
});

let reply: () => unknown = () => ({ items: [] });
let status = 200;
let upstream: MockUpstream;
let app: RunningApp;

beforeAll(async () => {
  upstream = mockUpstream({
    [OPENROUTER]: () => (status !== 200 ? json({ error: 'boom' }, status) : json({ choices: [{ message: { content: JSON.stringify(reply()) } }] })),
    'https://api.themoviedb.org/3/search/keyword': (call) =>
      json({ results: call.url.searchParams.get('query') === 'heist' ? [{ id: 10051, name: 'heist' }] : [] }),
    'https://api.themoviedb.org/3/discover/movie': (call) =>
      // Comédies (35) : trop peu de titres, la recette est écartée.
      json({ total_results: call.url.searchParams.get('with_genres') === '35' ? 5 : 500, results: [] }),
    'https://api.themoviedb.org/3/discover/tv': () => json({ total_results: 120, results: [] }),
  });
  app = await startApp({ fetch: upstream.fetch, lookupHost: fakeLookup() });
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  status = 200;
  reply = () => ({
    items: [
      { t: 'Casses parfaits', p: 'Des plans millimétrés qui déraillent.', k: 'movie', kw: ['heist'], m: 'cult' },
      { t: 'Rires rares', p: 'Trop rares pour être gardées.', k: 'movie', g: ['comedy'] },
      { t: 'À finir en un week-end', p: 'Des séries courtes.', k: 'tv', g: ['drama'], y1: 2018 },
      { t: 'Sans critère', p: 'Rien.', k: 'movie' },
    ],
  });
});

const get = (query: string, token = fullToken()): Promise<Response> => fetch(`${app.baseUrl}/${token}/lt/editorial${query}`);

describe('lt/editorial : route', () => {
  it('sert les collections valides, avec mots-clés résolus, puis depuis le cache', async () => {
    const before = upstream.callsTo(OPENROUTER).length;
    const res = await get('?lang=fr-FR');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { week: string; collections: { id: string; title: string; type: string; params: Record<string, string> }[] };
    expect(body.week).toMatch(/^\d{4}-W\d{2}$/);
    expect(body.collections.map((c) => c.title)).toEqual(['Casses parfaits', 'À finir en un week-end']);
    expect(body.collections[0].params.with_keywords).toBe('10051');
    expect(body.collections[1].type).toBe('tv');
    expect(body.collections[0].id).toMatch(/^ed-[0-9a-f]{10}$/);
    // Le prompt ne contient aucune donnée de compte, et demande la langue voulue.
    const prompt = upstream.callsTo(OPENROUTER).at(-1)!.body;
    expect(prompt).toContain('fr-FR');
    const again = await get('?lang=fr-FR');
    expect(again.status).toBe(200);
    expect(upstream.callsTo(OPENROUTER).length).toBe(before + 1);
  });

  it('refuse une langue invalide', async () => {
    expect((await get('?lang=fr_FR')).status).toBe(400);
  });

  it('sans clé OpenRouter : 404 service_not_configured', async () => {
    const res = await get('?lang=de-DE', tokenFor({ tmdbToken: KEYS.tmdbToken }));
    expect(res.status).toBe(404);
  });

  it('modèle en panne : erreur, puis pas de nouvel appel pendant la pause', async () => {
    status = 500;
    const first = await get('?lang=es-ES');
    expect(first.status).toBeGreaterThanOrEqual(500);
    const calls = upstream.callsTo(OPENROUTER).length;
    status = 200;
    const second = await get('?lang=es-ES');
    expect(second.status).toBe(503);
    expect(upstream.callsTo(OPENROUTER).length).toBe(calls);
  });
});
