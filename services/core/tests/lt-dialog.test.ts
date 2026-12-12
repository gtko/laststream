import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakeLookup, json, mockUpstream, type MockUpstream, postJson, startApp, type RunningApp, fullToken } from './lt-harness.js';
import { consensusHit, pickSubFiles, quoteTtl, TTL_QUOTE_RETRY, wikiTitleOf, type Located } from '../src/lt/dialog.js';

const OS = 'https://opensubtitles-v3.strem.io/subtitles';
const SRT_FR = `1\n00:00:05,000 --> 00:00:07,000\nObi-Wan ne t'a jamais dit\nce qui est arrivé à ton père.\n\n2\n01:42:10,000 --> 01:42:12,500\n<i>Non. Je suis ton père.</i>\n`;
const SRT_EN = `1\n01:42:10,000 --> 01:42:12,500\nNo. I am your father.\n`;

/** Pages Wikiquote par langue et par recherche. */
const wiki: Record<string, Record<string, string[]>> = {
  fr: { 'je suis ton père': ['Mark Hamill', 'L’Empire contre-attaque'], 'say my name': [] },
  en: { 'je suis ton père': [], 'say my name': ['Breaking Bad (TV series)'], 'I am your father': ['The Empire Strikes Back (film)'] },
};
const wikiHandler = (lang: string) => (call: { url: URL; headers: Record<string, string> }) => {
  expect(call.headers['user-agent']).toContain('Laststream');
  const titles = wiki[lang][call.url.searchParams.get('srsearch') ?? ''] ?? [];
  return json({ query: { search: titles.map((title) => ({ title })) } });
};

let upstream: MockUpstream;
let app: RunningApp;

beforeAll(async () => {
  upstream = mockUpstream({
    'https://fr.wikiquote.org/w/api.php': wikiHandler('fr'),
    'https://en.wikiquote.org/w/api.php': wikiHandler('en'),
    'https://api.themoviedb.org/3/search/movie': (call) => {
      const q = call.url.searchParams.get('query');
      if (q === 'L’Empire contre-attaque' || q === 'The Empire Strikes Back') return json({ results: [{ id: 1891, title: 'L’Empire contre-attaque', original_title: 'The Empire Strikes Back', release_date: '1980-05-20', poster_path: '/e.jpg' }] });
      if (q === 'Mark Hamill') return json({ results: [{ id: 5, title: 'Mark Hamill: une vie', release_date: '2020-01-01' }] }); // titre différent : refusé
      return json({ results: [] });
    },
    'https://api.themoviedb.org/3/search/tv': (call) =>
      json({ results: call.url.searchParams.get('query') === 'Breaking Bad' ? [{ id: 1396, name: 'Breaking Bad', first_air_date: '2008-01-20', poster_path: '/b.jpg' }] : [] }),
    'https://api.themoviedb.org/3/movie/1891/external_ids': () => json({ imdb_id: 'tt0080684' }),
    'https://api.themoviedb.org/3/movie/1891': () => json({ id: 1891, title: 'L\u2019Empire contre-attaque', release_date: '1980-05-20', poster_path: '/e.jpg' }),
    'https://api.themoviedb.org/3/movie/77': () => json({ id: 77, title: 'Un autre film', release_date: '2001-01-01' }),
    'https://api.themoviedb.org/3/movie/77/external_ids': () => json({ imdb_id: 'tt0000077' }),
    [`${OS}/movie/tt0000077.json`]: () => json({ subtitles: [{ id: '7', url: 'https://subs5.strem.io/en/7', lang: 'eng' }] }),
    'https://subs5.strem.io/en/7': () => new Response('1\n00:00:01,000 --> 00:00:02,000\nNothing to see here.\n'),
    [`${OS}/movie/tt0080684.json`]: () =>
      json({ subtitles: [
        { id: '1', url: 'http://subs5.strem.io/fr/1', lang: 'fre' }, // http : ignoré
        { id: '2', url: 'https://evil.example/fr/2', lang: 'fre' }, // hôte inconnu : ignoré
        { id: '3', url: 'https://subs5.strem.io/fr/3', lang: 'fre' },
        { id: '4', url: 'https://subs5.strem.io/en/4', lang: 'eng' },
      ] }),
    // Pannes OpenSubtitles : liste en erreur (film 88), fichier injoignable (film 99).
    'https://api.themoviedb.org/3/movie/88': () => json({ id: 88, title: 'Liste en panne', release_date: '2001-01-01' }),
    'https://api.themoviedb.org/3/movie/88/external_ids': () => json({ imdb_id: 'tt0000088' }),
    [`${OS}/movie/tt0000088.json`]: () => new Response('down', { status: 503 }),
    'https://api.themoviedb.org/3/movie/99': () => json({ id: 99, title: 'Fichier en panne', release_date: '2001-01-01' }),
    'https://api.themoviedb.org/3/movie/99/external_ids': () => json({ imdb_id: 'tt0000099' }),
    [`${OS}/movie/tt0000099.json`]: () => json({ subtitles: [{ id: '9', url: 'https://subs5.strem.io/en/9', lang: 'eng' }] }),
    'https://subs5.strem.io/en/9': () => { throw new Error('reset'); },
    'https://subs5.strem.io/fr/3': () => new Response(gzipSync(Buffer.from(SRT_FR))),
    'https://subs5.strem.io/en/4': () => new Response(SRT_EN),
  });
  app = await startApp({ fetch: upstream.fetch, lookupHost: fakeLookup() });
});

afterAll(async () => { await app.close(); });

const post = (body: unknown): Promise<Response> => fetch(`${app.baseUrl}/${fullToken()}/lt/quote`, postJson(body));

describe('lt/quote (gratuit : Wikiquote, TMDB, OpenSubtitles)', () => {
  it('retrouve le film par Wikiquote et le moment dans ses sous-titres (gzip accepté), sans aucun modèle', async () => {
    const res = await post({ query: 'la scène où il dit "je suis ton père"', language: 'fr-FR' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect((body.item as Record<string, unknown>).id).toBe(1891);
    expect(body.imdb).toBe('tt0080684');
    expect(body.at).toBe(6130);
    expect(body.line).toBe('Non. Je suis ton père.');
    expect(upstream.calls.some((c) => c.url.hostname === 'openrouter.ai')).toBe(false);
    expect(upstream.calls.some((c) => c.url.hostname === 'evil.example')).toBe(false);
  });

  it('films proposés par la recherche par description : vérifiés dans leurs sous-titres, avant Wikiquote', async () => {
    const before = upstream.callsTo('https://fr.wikiquote.org/w/api.php').length;
    const body = (await (await post({ query: '« Non, je suis ton père »', language: 'fr-FR', candidates: [{ id: 77, type: 'movie' }, { id: 1891, type: 'movie' }, { id: 'x' }] })).json()) as Record<string, unknown>;
    expect((body.item as Record<string, unknown>).id).toBe(1891);
    expect(body.at).toBe(6130);
    // Trouvé parmi les candidats : Wikiquote n'est pas interrogé.
    expect(upstream.callsTo('https://fr.wikiquote.org/w/api.php').length).toBe(before);
  });

  it('série : la fiche seule, sans épisode ni moment', async () => {
    const body = (await (await post({ query: 'the scene where he says say my name', language: 'fr-FR' })).json()) as Record<string, unknown>;
    expect((body.item as Record<string, unknown>).id).toBe(1396);
    expect(body.at).toBeUndefined();
  });

  it('sous-titres injoignables (liste ou fichier) : pas de moment, sans erreur', async () => {
    const body = (await (await post({ query: '« Un magicien n’est jamais en retard »', language: 'fr-FR', candidates: [{ id: 88, type: 'movie' }, { id: 99, type: 'movie' }] })).json()) as Record<string, unknown>;
    expect(body.at).toBeUndefined();
    expect(upstream.callsTo(`${OS}/movie/tt0000088.json`).length).toBeGreaterThan(0);
    expect(upstream.callsTo('https://subs5.strem.io/en/9').length).toBeGreaterThan(0);
  });

  it('rien sur Wikiquote : objet vide ; entrée invalide : 400', async () => {
    expect(await (await post({ query: 'une phrase que personne ne dit jamais' })).json()).toEqual({});
    expect((await post({ query: 'ab' })).status).toBe(400);
    expect((await post({ query: 'je suis ton père', language: 'français' })).status).toBe(400);
  });

  it('wikiTitleOf', () => {
    expect(wikiTitleOf('Breaking Bad (série télévisée)')).toEqual({ title: 'Breaking Bad', hint: 'tv' });
    expect(wikiTitleOf('Alien (film)')).toEqual({ title: 'Alien', hint: 'movie' });
    expect(wikiTitleOf('Mark Hamill')).toEqual({ title: 'Mark Hamill', hint: null });
  });
});

describe('calage de la réplique sur plusieurs copies', () => {
  const at = (start: number, score = 0.9, lang = 'eng'): Located => ({ hit: { start, end: start + 2, text: 'x', score, matched: [] } as unknown as Located['hit'], lang });

  it('retient le calage le plus répandu (médiane du groupe), pas le meilleur score isolé', () => {
    expect(consensusHit([at(6130, 1), at(5880, 0.8), at(5884, 0.8), at(5878, 0.7)])?.hit.start).toBe(5880);
    expect(consensusHit([at(100, 0.7), at(400, 0.95)])?.hit.start).toBe(400);
    expect(consensusHit([at(50)])?.hit.start).toBe(50);
    expect(consensusHit([])).toBeNull();
  });

  it('plusieurs fichiers par langue, dans l’ordre des langues, au plus max', () => {
    const list = [{ url: 'e1', lang: 'eng' }, { url: 'f1', lang: 'fre' }, { url: 'e2', lang: 'eng' }, { url: 'e3', lang: 'eng' }, { url: 'e4', lang: 'eng' }, { url: 'f2', lang: 'fre' }];
    expect(pickSubFiles(list, ['en'], 6, 3).map((f) => f.url)).toEqual(['e1', 'e2', 'e3']);
    expect(pickSubFiles(list, ['fr', 'en'], 4, 3).map((f) => f.url)).toEqual(['f1', 'f2', 'e1', 'e2']);
    expect(pickSubFiles(list, ['fr', 'en'], 2).map((f) => f.url)).toEqual(['f1', 'e1']);
  });
});

describe('cache de /lt/quote', () => {
  it('sous-titres illisibles (panne OpenSubtitles) : « introuvable » gardé 2 minutes seulement', () => {
    expect(quoteTtl({}, true)).toBe(TTL_QUOTE_RETRY);
    expect(quoteTtl({ item: { id: 120 } }, true)).toBe(TTL_QUOTE_RETRY);
    expect(quoteTtl({}, false)).toBeGreaterThan(TTL_QUOTE_RETRY);
    expect(quoteTtl({ item: { id: 120 } }, false)).toBeGreaterThan(quoteTtl({}, false));
    // Moment retrouvé : longue durée, même si un autre fichier a échoué.
    expect(quoteTtl({ item: { id: 120 }, at: 512 }, true)).toBe(30 * 24 * 3600e3);
  });
});
