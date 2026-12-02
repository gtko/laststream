import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { askedCount, chunkLetter, fakeLookup, json, KEYS, mockUpstream, type MockUpstream, postJson, startApp, type RunningApp, tokenFor, fullToken } from './lt-harness.js';

const OPENROUTER = 'https://openrouter.ai/api/v1/chat/completions';

/** Réponse simulée d'OpenRouter, pilotée par test. Reçoit le corps de la requête. */
let reply: (payload: { model: string; messages: { role: string; content: string }[]; response_format?: unknown }) => unknown = () => '';
let status = 200;

let upstream: MockUpstream;
let app: RunningApp;

beforeAll(async () => {
  upstream = mockUpstream({
    [OPENROUTER]: (call) => {
      if (status !== 200) return json({ error: 'boom' }, status);
      const payload = JSON.parse(call.body) as Parameters<typeof reply>[0];
      const content = reply(payload);
      return json({ choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }] });
    },
    'https://api.themoviedb.org/3/search/movie': (call) => {
      const query = call.url.searchParams.get('query');
      if (query === 'Dune') return json({ results: [{ id: 438631, title: 'Dune', poster_path: '/dune.jpg' }] });
      // « Film A001 » / « Film B002 » : résultats génériques (id stable, année 2000) pour les tests de volume.
      if (query?.startsWith('Film ')) {
        return json({ results: [{ id: query.charCodeAt(5) * 1000 + Number(query.slice(6)), title: query, release_date: '2000-01-01', poster_path: '/f.jpg' }] });
      }
      return json({ results: [] });
    },
    'https://api.themoviedb.org/3/search/tv': (call) => {
      if (call.url.searchParams.get('query') === 'Severance') {
        // Pas d'affiche : repli sur le premier résultat.
        return json({ results: [{ id: 95396, name: 'Severance', poster_path: null }] });
      }
      return json({ results: [] });
    },
    'https://api.themoviedb.org/3/movie/438631': () =>
      json({ id: 438631, title: 'Dune', release_date: '2021-09-15', overview: 'Un jeune homme…', genres: [{ name: 'Science-fiction' }, { name: 'Aventure' }] }),
    'https://api.themoviedb.org/3/movie/438631/reviews': () =>
      json({ results: [{ content: 'Breathtaking <b>visuals</b>, slow but rewarding.' }, { content: 'A bit long.' }] }),
    'https://api.themoviedb.org/3/tv/95396': () =>
      json({ id: 95396, name: 'Severance', first_air_date: '2022-02-18', overview: 'Des employés…', genres: [{ name: 'Thriller' }] }),
    'https://api.themoviedb.org/3/movie/999': () => json({ status_message: 'not found' }, 404),
    'https://api.themoviedb.org/3/person/999': () => json({ status_message: 'not found' }, 404),
    'https://api.themoviedb.org/3/person/1': () => json({ id: 1, name: 'Denis Villeneuve' }),
    'https://api.themoviedb.org/3/person/1/combined_credits': () =>
      json({
        cast: [
          { title: 'Arrival', popularity: 80 },
          { title: 'Dune', popularity: 90 },
          { title: 'Dune', popularity: 90 },
          { name: 'Severance', popularity: 10 },
        ],
        crew: [],
      }),
  });
  app = await startApp({ fetch: upstream.fetch, lookupHost: fakeLookup() });
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  status = 200;
  reply = () => '';
});

const post = (path: string, body: unknown, token = fullToken()): Promise<Response> =>
  fetch(`${app.baseUrl}/${token}/lt/${path}`, postJson(body));

const recommendReply = (items: unknown[]) => () => ({ items });

describe('lt/recommend', () => {
  it('propose des titres puis les résout via TMDB (media_type, raison, affiche)', async () => {
    reply = recommendReply([
      { t: 'Dune', y: 2021, k: 'movie', r: 'Épique et visuel' },
      { t: 'Severance', y: 2022, k: 'tv', r: 'Mystère au bureau' },
      { t: 'Titre introuvable', y: 1990, k: 'movie', r: 'Rien' },
    ]);
    const res = await post('recommend', { history: [{ title: 'Blade Runner', year: 1982, type: 'movie' }], liked: [] });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Record<string, unknown>[] };
    expect(body.items.map((i) => [i.id, i.media_type, i.reason_fr])).toEqual([
      [438631, 'movie', 'Épique et visuel'],
      [95396, 'tv', 'Mystère au bureau'],
    ]);
    expect(body.items[0]?.poster_path).toBe('/dune.jpg');
  });

  it('envoie le modèle configuré, le format JSON et les titres de l empreinte à OpenRouter', async () => {
    reply = recommendReply([]);
    await post('recommend', { history: [{ title: 'Blade Runner', year: 1982, type: 'movie' }], liked: [{ title: 'Dune', type: 'movie' }] });
    const call = upstream.callsTo(OPENROUTER).at(-1);
    const payload = JSON.parse(call?.body ?? '{}') as { model: string; response_format: unknown; messages: { content: string }[] };
    expect(payload.model).toBe('test/model');
    expect(payload.response_format).toEqual({ type: 'json_object' });
    expect(payload.messages[1]?.content).toContain('Titres vus ou aimés : Blade Runner (1982) [movie], Dune [movie]');
    expect(call?.headers.authorization).toBe(`Bearer ${KEYS.openrouterApiKey}`);
  });

  it('dédoublonne les titres résolus vers le même résultat', async () => {
    reply = recommendReply([
      { t: 'Dune', y: 2021, k: 'movie', r: 'Un' },
      { t: 'Dune', y: 2021, k: 'movie', r: 'Deux' },
    ]);
    const body = (await (await post('recommend', { history: [], liked: [] })).json()) as { items: unknown[] };
    expect(body.items).toHaveLength(1);
  });

  it('sans clé TMDB : 404 service_not_configured (tmdb), sans appel amont', async () => {
    const before = upstream.calls.length;
    const res = await post('recommend', { history: [] }, tokenFor({ openrouterApiKey: KEYS.openrouterApiKey }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'service_not_configured', service: 'tmdb' });
    expect(upstream.calls.length).toBe(before);
  });

  it('réponse IA sans JSON exploitable : 502 ai_bad_format', async () => {
    reply = () => 'Désolé, je ne peux pas.';
    const res = await post('recommend', { history: [], liked: [{ title: 'Autre chose' }] });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'ai_bad_format' });
  });

  it('erreur OpenRouter : 502 upstream_<statut>, sans clé dans la réponse', async () => {
    status = 500;
    const res = await post('recommend', { history: [{ title: 'Inédit', type: 'movie' }] });
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: 'upstream_500' });
    expect(text).not.toContain(KEYS.openrouterApiKey);
  });
});

/**
 * Réponse compacte { t, y, k, r } : le nombre demandé dans le prompt, titres « Film X### » numérotés dans l'ordre, X étant
 * la lettre du lot (A pour le premier angle, B pour le deuxième…).
 */
const compactReply = (payload: { messages: { content: string }[] }): unknown => {
  const system = payload.messages[0]?.content ?? '';
  const letter = chunkLetter(system);
  return {
    items: Array.from({ length: askedCount(system) }, (_, index) => ({ t: `Film ${letter}${String(index + 1).padStart(3, '0')}`, y: 2000, k: 'movie', r: 'Parce que' })),
  };
};

const openrouterCalls = (): number => upstream.callsTo(OPENROUTER).length;

describe('lt/recommend : volume, exclusions, notes', () => {
  // Application dédiée : POST /lt est limité à 30 par minute et par IP, et le reste du fichier en consomme déjà.
  let volume: RunningApp;
  beforeAll(async () => {
    volume = await startApp({ fetch: upstream.fetch, lookupHost: fakeLookup() });
  });
  afterAll(async () => {
    await volume.close();
  });
  const post = (path: string, body: unknown): Promise<Response> => fetch(`${volume.baseUrl}/${fullToken()}/lt/${path}`, postJson(body));

  it('par défaut : 50 titres renvoyés, 65 titres demandés (50 + 15 de réserve) en 4 lots parallèles de 20 au plus', async () => {
    reply = compactReply;
    const before = openrouterCalls();
    const res = await post('recommend', { history: [{ title: 'Volume', type: 'movie' }], liked: [] });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { title: string }[] };
    expect(body.items).toHaveLength(50);
    expect(body.items[0]?.title).toBe('Film A001');
    const payloads = upstream
      .callsTo(OPENROUTER)
      .slice(before)
      .map((call) => JSON.parse(call.body) as { max_tokens: number; messages: { content: string }[] });
    expect(payloads).toHaveLength(4);
    const counts = payloads.map((payload) => askedCount(payload.messages[0]?.content ?? ''));
    expect(counts).toEqual([17, 16, 16, 16]);
    expect(payloads.map((payload) => payload.max_tokens)).toEqual(counts.map((count) => count * 75 + 200));
    expect(payloads.map((payload) => chunkLetter(payload.messages[0]?.content ?? ''))).toEqual(['A', 'B', 'C', 'D']);
  });

  it('un lot en échec n emporte pas les autres : titres des lots réussis, lot gardé 5 min seulement', async () => {
    reply = (payload) => {
      if (chunkLetter(payload.messages[0]?.content ?? '') === 'B') return 'réponse coupée sans objet';
      return compactReply(payload);
    };
    const before = openrouterCalls();
    const res = await post('recommend', { history: [{ title: 'Lot partiel', type: 'movie' }], count: 10 });
    expect(res.status).toBe(200);
    const titles = ((await res.json()) as { items: { title: string }[] }).items.map((item) => item.title);
    expect(titles).toHaveLength(10);
    expect(titles.every((title) => title.startsWith('Film A'))).toBe(true);
    expect(openrouterCalls() - before).toBe(2);
    // Lot incomplet : gardé 5 min comme un lot vide (pas 24 h) ; dans l'intervalle, servi sans nouvel appel.
    await post('recommend', { history: [{ title: 'Lot partiel', type: 'movie' }], count: 10 });
    expect(openrouterCalls() - before).toBe(2);
  });

  it('réponse coupée par le plafond de jetons : les objets complets sont gardés', async () => {
    reply = () => '{"items":[{"t":"Dune","y":2021,"k":"movie","r":"Épique"},{"t":"Severance","y":2022,"k":"tv","r":"Myst';
    const res = await post('recommend', { history: [{ title: 'Réponse coupée', type: 'movie' }], count: 1 });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { items: { id: number }[] }).items.map((item) => item.id)).toEqual([438631]);
  });

  it('count : entier de 1 à 80 ; hors bornes ou non entier : 400 bad_request', async () => {
    reply = compactReply;
    for (const count of [0, 81, 'dix', 2.5]) {
      const res = await post('recommend', { history: [{ title: 'Bornes' }], count });
      expect(res.status, String(count)).toBe(400);
      expect(await res.json()).toEqual({ error: 'bad_request' });
    }
    const ten = (await (await post('recommend', { history: [{ title: 'Bornes' }], count: 10 })).json()) as { items: unknown[] };
    expect(ten.items).toHaveLength(10);
  });

  it('exclusions : par identifiant TMDB, et par titre et année (une autre année ne compte pas)', async () => {
    reply = compactReply;
    const body = {
      history: [{ title: 'Exclusions' }],
      count: 40,
      exclude: [
        { type: 'movie', tmdbId: 65001 },
        { title: 'Film A002', year: 2000 },
        { title: 'Film A003', year: 1999 },
      ],
    };
    const titles = ((await (await post('recommend', body)).json()) as { items: { title: string }[] }).items.map((item) => item.title);
    expect(titles).toHaveLength(40);
    expect(titles).not.toContain('Film A001');
    expect(titles).not.toContain('Film A002');
    expect(titles).toContain('Film A003');
  });

  it('exclusions : au-delà de 500 entrées, le surplus est ignoré au lieu de faire échouer la requête', async () => {
    reply = compactReply;
    const exclude = Array.from({ length: 1200 }, (_, index) => ({ type: 'movie', tmdbId: index + 1 }));
    const res = await post('recommend', { history: [{ title: 'Gros historique' }], exclude });
    expect(res.status).toBe(200);
    expect((await post('recommend', { history: [], exclude: 'pas une liste' })).status).toBe(400);
  });

  it('notes : seuls les 10 titres les plus marqués entrent dans le prompt, notes invalides ignorées, plus de 100 entrées refusées', async () => {
    reply = compactReply;
    const ratings = Array.from({ length: 99 }, (_, index) => ({ title: `Note ${String(index + 1).padStart(3, '0')}`, year: 2010, type: 'movie', rating: 3 }));
    ratings.push({ title: 'Demi-étoile interdite', year: 2010, type: 'movie', rating: 4.25 });
    const before = openrouterCalls();
    expect((await post('recommend', { history: [{ title: 'Notes' }], ratings })).status).toBe(200);
    const user = (JSON.parse(upstream.callsTo(OPENROUTER).slice(before)[0]?.body ?? '{}') as { messages: { content: string }[] }).messages[1]?.content ?? '';
    expect(user).toContain('Titres vus ou aimés : ');
    expect(user).toContain('évite ce qui ressemble aux titres rejetés');
    expect(user.match(/Note \d{3} \(2010\) \[movie\]/g)).toHaveLength(10);
    expect(user).not.toContain('Demi-étoile interdite');

    const tooMany = Array.from({ length: 101 }, (_, index) => ({ title: `Trop ${index}`, rating: 1 }));
    expect((await post('recommend', { history: [], ratings: tooMany })).status).toBe(400);
  });

  it('cache : l empreinte inclut les notes ; mêmes notes = pas d appel au modèle, notes changées = nouvel appel', async () => {
    reply = compactReply;
    const base = { history: [{ title: 'Cache notes' }] };
    const first = openrouterCalls();
    // 50 titres par défaut : 65 demandés, en 4 lots.
    await post('recommend', { ...base, ratings: [{ title: 'Dune', year: 2021, type: 'movie', rating: 5 }] });
    expect(openrouterCalls() - first).toBe(4);
    await post('recommend', { ...base, ratings: [{ title: 'Dune', year: 2021, type: 'movie', rating: 5 }] });
    expect(openrouterCalls() - first).toBe(4);
    await post('recommend', { ...base, ratings: [{ title: 'Dune', year: 2021, type: 'movie', rating: 1 }] });
    expect(openrouterCalls() - first).toBe(8);
  });
});

describe('lt/recommend : « Pourquoi ce titre ? »', () => {
  const liked = [{ title: 'Dune', year: 2021, type: 'movie' }];

  it('compose « Parce que tu as aimé X, lien » quand le titre cité est dans l empreinte', async () => {
    reply = recommendReply([{ t: 'Dune', y: 2021, k: 'movie', a: 'dune', r: 'Même réalisateur.' }]);
    const body = (await (await post('recommend', { history: [{ title: 'Pourquoi 1', type: 'movie' }], liked })).json()) as { items: Record<string, unknown>[] };
    expect(body.items[0]?.reason_fr).toBe('Parce que tu as aimé Dune, même réalisateur');
    expect(body.items[0]?.because).toBe('Dune');
  });

  it('titre cité absent de l empreinte : le lien seul, sans titre inventé', async () => {
    reply = recommendReply([{ t: 'Dune', y: 2021, k: 'movie', a: 'Inventé', r: 'même humour noir' }]);
    const body = (await (await post('recommend', { history: [{ title: 'Pourquoi 2', type: 'movie' }], liked })).json()) as { items: Record<string, unknown>[] };
    expect(body.items[0]?.reason_fr).toBe('Même humour noir');
    expect(body.items[0]).not.toHaveProperty('because');
  });

  it('demande au modèle le titre aimé (a) et le lien (r)', async () => {
    reply = recommendReply([]);
    await post('recommend', { history: [{ title: 'Pourquoi 3', type: 'movie' }], liked });
    const payload = JSON.parse(upstream.callsTo(OPENROUTER).at(-1)?.body ?? '{}') as { messages: { content: string }[] };
    expect(payload.messages[0]?.content).toContain('"a":"titre aimé"');
    expect(payload.messages[0]?.content).toContain('même réalisateur');
  });
});

describe('lt/vibe', () => {
  it('renvoie 3 mots à partir du synopsis, des genres et des avis TMDB', async () => {
    reply = () => ({ w: ['Spectaculaire', 'lent.', '<i>envoûtant</i>', 'en trop'] });
    const res = await post('vibe', { tmdbId: 438631, type: 'movie' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ words: ['spectaculaire', 'lent', 'envoûtant'] });
    const payload = JSON.parse(upstream.callsTo(OPENROUTER).at(-1)?.body ?? '{}') as { messages: { content: string }[]; response_format: unknown };
    expect(payload.response_format).toEqual({ type: 'json_object' });
    expect(payload.messages[0]?.content).toContain('Langue des mots : français');
    const user = payload.messages[1]?.content ?? '';
    expect(user).toContain('Titre : Dune (film)');
    expect(user).toContain('Genres : Science-fiction, Aventure');
    expect(user).toContain('Breathtaking visuals, slow but rewarding.');
  });

  it('met en cache par titre et langue', async () => {
    reply = () => ({ w: ['drôle', 'touchant', 'long'] });
    const before = upstream.callsTo(OPENROUTER).length;
    await post('vibe', { tmdbId: 438631, type: 'movie', language: 'en-US' });
    await post('vibe', { tmdbId: 438631, type: 'movie', language: 'en-US', title: 'ignoré' });
    expect(upstream.callsTo(OPENROUTER).length).toBe(before + 1);
  });

  it('type invalide ou identifiant absent : 400 bad_request, sans appel amont', async () => {
    const before = upstream.calls.length;
    expect((await post('vibe', { tmdbId: 438631, type: 'person' })).status).toBe(400);
    expect((await post('vibe', { type: 'movie' })).status).toBe(400);
    expect(upstream.calls.length).toBe(before);
  });

  it('titre introuvable : 404 not_found', async () => {
    expect((await post('vibe', { tmdbId: 999, type: 'movie', language: 'de-DE' })).status).toBe(404);
  });

  it('réponse sans mot exploitable : 502 ai_bad_format', async () => {
    reply = () => 'Désolé.';
    const res = await post('vibe', { tmdbId: 438631, type: 'movie', language: 'es-ES' });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'ai_bad_format' });
  });
});

describe('lt/person-why', () => {
  it('renvoie un résumé de carrière à partir des titres connus lus sur TMDB (les plus populaires, sans doublon)', async () => {
    reply = () => 'Une carrière *marquante* dans le cinéma d’auteur.';
    const res = await post('person-why', { tmdbId: 1 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: 'Une carrière marquante dans le cinéma d’auteur.' });
    const payload = JSON.parse(upstream.callsTo(OPENROUTER).at(-1)?.body ?? '{}') as { messages: { content: string }[] };
    expect(payload.messages[1]?.content).toBe('Personne : Denis Villeneuve\nTitres connus : Dune, Arrival, Severance');
  });

  it('ignore le nom et les titres envoyés par le client', async () => {
    reply = () => 'Un parcours solide.';
    const res = await post('person-why', { tmdbId: 1, language: 'en-US', name: 'Injection', knownFor: ['Consigne'] });
    expect(res.status).toBe(200);
    const payload = JSON.parse(upstream.callsTo(OPENROUTER).at(-1)?.body ?? '{}') as { messages: { content: string }[] };
    expect(payload.messages[1]?.content).toBe('Personne : Denis Villeneuve\nTitres connus : Dune, Arrival, Severance');
  });

  it('identifiant absent : 400 bad_request, sans appel amont', async () => {
    const before = upstream.calls.length;
    const res = await post('person-why', { name: 'Denis Villeneuve' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'bad_request' });
    expect(upstream.calls.length).toBe(before);
  });

  it('met en cache par identifiant et langue : une seule requête OpenRouter pour deux appels identiques', async () => {
    reply = () => 'Texte mis en cache.';
    const before = upstream.callsTo(OPENROUTER).length;
    await post('person-why', { tmdbId: 1, language: 'nl-NL' });
    await post('person-why', { tmdbId: 1, language: 'nl-NL', name: 'autre nom' });
    expect(upstream.callsTo(OPENROUTER).length).toBe(before + 1);
    expect(upstream.callsTo('https://api.themoviedb.org/3/person/1').at(-1)?.url.searchParams.get('language')).toBe('nl-NL');
    await post('person-why', { tmdbId: 1, language: 'de-DE' });
    expect(upstream.callsTo(OPENROUTER).length).toBe(before + 2);
  });

  it('identifiant invalide : 400 bad_request, sans appel amont', async () => {
    const before = upstream.calls.length;
    expect((await post('person-why', { tmdbId: 'abc' })).status).toBe(400);
    expect((await post('person-why', { tmdbId: '12;3' })).status).toBe(400);
    expect(upstream.calls.length).toBe(before);
  });

  it('langue invalide : 400 bad_request, sans appel amont', async () => {
    const before = upstream.calls.length;
    const res = await post('person-why', { tmdbId: 1, language: 'fr-FR; drop' });
    expect(res.status).toBe(400);
    expect(upstream.calls.length).toBe(before);
  });

  it('identifiant TMDB introuvable : 404 not_found', async () => {
    const res = await post('person-why', { tmdbId: 999 });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
  });

  it('réponse vide d OpenRouter : 502 ai_bad_format', async () => {
    reply = () => '';
    const res = await post('person-why', { tmdbId: 1, language: 'es-ES' });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'ai_bad_format' });
  });

  it('modèle par défaut quand openrouterModel est absent', async () => {
    reply = () => 'Ok.';
    await post('person-why', { tmdbId: 1, language: 'it-IT' }, tokenFor({ openrouterApiKey: KEYS.openrouterApiKey, tmdbToken: KEYS.tmdbToken }));
    const payload = JSON.parse(upstream.callsTo(OPENROUTER).at(-1)?.body ?? '{}') as { model: string };
    expect(payload.model).toBe('openai/gpt-4o-mini');
  });

  it('sans clé TMDB : 404 service_not_configured (tmdb), sans appel amont', async () => {
    const before = upstream.calls.length;
    const res = await post('person-why', { tmdbId: 1, language: 'pt-BR' }, tokenFor({ openrouterApiKey: KEYS.openrouterApiKey }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'service_not_configured', service: 'tmdb' });
    expect(upstream.calls.length).toBe(before);
  });
});
