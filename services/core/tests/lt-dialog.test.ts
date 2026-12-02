import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fakeLookup, json, mockUpstream, type MockUpstream, postJson, startApp, type RunningApp, fullToken } from './lt-harness.js';

const OPENROUTER = 'https://openrouter.ai/api/v1/chat/completions';
const OS = 'https://opensubtitles-v3.strem.io/subtitles';

const SRT_FR = `1\n00:00:05,000 --> 00:00:07,000\nObi-Wan ne t'a jamais dit\nce qui est arrivé à ton père.\n\n2\n01:42:10,000 --> 01:42:12,500\n<i>Non. Je suis ton père.</i>\n`;
const SRT_EN = `1\n01:42:10,000 --> 01:42:12,500\nNo. I am your father.\n`;
const SRT_EP = `1\n00:21:03,000 --> 00:21:05,000\nSay my name.\n`;

let reply: (payload: { messages: { role: string; content: string }[] }) => unknown = () => ({});
let quotaOpen = true;
const quotaTakes: { provider: string; budget: number }[] = [];
let upstream: MockUpstream;
let app: RunningApp;

beforeAll(async () => {
  upstream = mockUpstream({
    [OPENROUTER]: (call) => {
      const content = reply(JSON.parse(call.body) as Parameters<typeof reply>[0]);
      return json({ choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }] });
    },
    'https://api.themoviedb.org/3/search/movie': (call) =>
      json({ results: call.url.searchParams.get('query') === 'The Empire Strikes Back' ? [{ id: 1891, title: "L'Empire contre-attaque", release_date: '1980-05-20', poster_path: '/e.jpg' }] : [] }),
    'https://api.themoviedb.org/3/search/tv': (call) =>
      json({ results: call.url.searchParams.get('query') === 'Breaking Bad' ? [{ id: 1396, name: 'Breaking Bad', first_air_date: '2008-01-20', poster_path: '/b.jpg' }] : [] }),
    'https://api.themoviedb.org/3/movie/1891/external_ids': () => json({ imdb_id: 'tt0080684' }),
    'https://api.themoviedb.org/3/tv/1396/external_ids': () => json({ imdb_id: 'tt0903747' }),
    [`${OS}/movie/tt0080684.json`]: () =>
      json({ subtitles: [
        { id: '1', url: 'http://subs5.strem.io/fr/1', lang: 'fre' }, // http : ignoré
        { id: '2', url: 'https://evil.example/fr/2', lang: 'fre' }, // hôte inconnu : ignoré
        { id: '3', url: 'https://subs5.strem.io/fr/3', lang: 'fre' },
        { id: '4', url: 'https://subs5.strem.io/en/4', lang: 'eng' },
      ] }),
    'https://subs5.strem.io/fr/3': () => new Response(gzipSync(Buffer.from(SRT_FR))),
    'https://subs5.strem.io/en/4': () => new Response(SRT_EN),
    [`${OS}/series/tt0903747%3A5%3A7.json`]: () => json({ subtitles: [{ id: '9', url: 'https://subs5.strem.io/en/9', lang: 'eng' }] }),
    'https://subs5.strem.io/en/9': () => new Response(SRT_EP),
  });
  app = await startApp({
    fetch: upstream.fetch,
    lookupHost: fakeLookup(),
    extra: { mdblistQuota: { take: (provider, budget) => { quotaTakes.push({ provider, budget }); return Promise.resolve(quotaOpen); } } },
  });
});

afterAll(async () => { await app.close(); });

beforeEach(() => {
  quotaOpen = true;
  quotaTakes.length = 0;
  reply = () => ({});
});

const post = (path: string, body: unknown): Promise<Response> => fetch(`${app.baseUrl}/${fullToken()}/lt/${path}`, postJson(body));

describe('lt/quote', () => {
  it('reconnaît la réplique, résout le film et trouve le moment dans les sous-titres (gzip accepté)', async () => {
    reply = () => ({ t: 'The Empire Strikes Back', y: 1980, k: 'movie', s: null, e: null, l: 'No. I am your father.', lt: 'Non. Je suis ton père.', c: 'Dark Vador' });
    const res = await post('quote', { query: 'la scène où il dit "je suis ton père"', language: 'fr-FR' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect((body.item as Record<string, unknown>).id).toBe(1891);
    expect(body.imdb).toBe('tt0080684');
    expect(body.at).toBe(6130);
    expect(body.line).toBe('Non. Je suis ton père.');
    expect(body.character).toBe('Dark Vador');
    expect(quotaTakes).toEqual([{ provider: 'openrouter-quote', budget: 2000 }]);
    // Les adresses refusées ne sont jamais contactées.
    expect(upstream.calls.some((c) => c.url.hostname === 'evil.example')).toBe(false);
  });

  it('série : saison et épisode du modèle, moment dans les sous-titres de l épisode', async () => {
    reply = () => ({ t: 'Breaking Bad', y: 2008, k: 'tv', s: 5, e: 7, l: 'Say my name.', lt: 'Dis mon nom.', c: 'Walter White' });
    const res = await post('quote', { query: 'la scène où il dit say my name', language: 'fr-FR' });
    const body = (await res.json()) as Record<string, unknown>;
    expect([body.season, body.episode, body.at]).toEqual([5, 7, 1263]);
  });

  it('réplique non reconnue : objet vide ; budget épuisé : 429', async () => {
    reply = () => ({});
    expect(await (await post('quote', { query: 'une phrase que personne ne dit jamais' })).json()).toEqual({});
    quotaOpen = false;
    const res = await post('quote', { query: 'encore une autre phrase inconnue' });
    expect(res.status).toBe(429);
  });

  it('entrée invalide : 400', async () => {
    expect((await post('quote', { query: 'ab' })).status).toBe(400);
    expect((await post('quote', { query: 'je suis ton père', language: 'français' })).status).toBe(400);
  });
});

describe('lt/dialog', () => {
  it('le modèle désigne des lignes valides, dédoublonnées', async () => {
    reply = (p) => {
      expect(p.messages[1].content).toContain('1|No. I am your father.');
      return { hits: [{ i: 1, r: 'Vador révèle être son père' }, { i: 1, r: 'doublon' }, { i: 99, r: 'hors liste' }] };
    };
    const res = await post('dialog', { query: 'la révélation de Vador', language: 'fr-FR', lines: ['Luke...', 'No. I am your father.'] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hits: [{ i: 1, why: 'Vador révèle être son père' }] });
    expect(quotaTakes[0]?.provider).toBe('openrouter-dialog');
  });

  it('sans lignes ou trop de lignes : 400', async () => {
    expect((await post('dialog', { query: 'la révélation', lines: [] })).status).toBe(400);
    expect((await post('dialog', { query: 'la révélation', lines: Array.from({ length: 1601 }, () => 'x') })).status).toBe(400);
  });
});
