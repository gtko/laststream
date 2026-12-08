import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fakeLookup, json, mockUpstream, type MockUpstream, postJson, startApp, type RunningApp, fullToken } from './lt-harness.js';

const OPENROUTER = 'https://openrouter.ai/api/v1/chat/completions';

/** Réponse simulée du modèle, pilotée par test. */
let reply: (payload: { messages: { role: string; content: string }[]; reasoning?: unknown }) => unknown = () => ({ items: [] });
/** Réponse simulée complète (statut, forme), prioritaire sur `reply` quand elle est définie. */
let raw: ((payload: Record<string, unknown>) => Response) | null = null;
/** Garde de budget simulée : true = appel au modèle permis. */
let quotaOpen = true;
/** Limite du compte simulée : true = le compte peut encore chercher aujourd'hui. */
let accountOpen = true;
const quotaTakes: { provider: string; budget: number }[] = [];

let upstream: MockUpstream;
let app: RunningApp;

beforeAll(async () => {
  upstream = mockUpstream({
    [OPENROUTER]: (call) => {
      if (raw !== null) return raw(JSON.parse(call.body) as Record<string, unknown>);
      const content = reply(JSON.parse(call.body) as Parameters<typeof reply>[0]);
      return json({ choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }] });
    },
    'https://api.themoviedb.org/3/search/movie': (call) => {
      const query = call.url.searchParams.get('query');
      const year = call.url.searchParams.get('year');
      // Année décalée d'un an par le modèle : rien avec l'année, trouvé sans.
      if (query === 'Electric Dreams') return json({ results: year === null ? [{ id: 26_517, title: 'Electric Dreams', release_date: '1984-07-20', poster_path: '/ed.jpg' }] : [] });
      if (query === 'Short Circuit') return json({ results: [{ id: 2605, title: 'Short Circuit', release_date: '1986-05-09', poster_path: '/sc.jpg' }] });
      return json({ results: [] });
    },
    'https://api.themoviedb.org/3/search/tv': () => json({ results: [] }),
  });
  app = await startApp({
    fetch: upstream.fetch,
    lookupHost: fakeLookup(),
    extra: {
      mdblistQuota: {
        take: (provider, budget) => {
          quotaTakes.push({ provider, budget });
          return Promise.resolve(provider.includes(':') ? accountOpen : quotaOpen);
        },
      },
    },
  });
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  quotaOpen = true;
  accountOpen = true;
  quotaTakes.length = 0;
  reply = () => ({ items: [] });
  raw = null;
});

const post = (body: unknown): Promise<Response> => fetch(`${app.baseUrl}/${fullToken()}/lt/describe`, postJson(body));

describe('lt/describe', () => {
  it('transforme la phrase en titres résolus via TMDB, dans l ordre du modèle (année décalée tolérée)', async () => {
    reply = () => ({
      items: [
        { t: 'Electric Dreams', y: 1985, k: 'movie', r: 'Un ordinateur tombe amoureux' },
        { t: 'Titre inventé', y: 1983, k: 'movie', r: 'Rien' },
        { t: 'Short Circuit', y: 1986, k: 'movie', r: 'Un robot devenu vivant' },
      ],
    });
    const res = await post({ query: 'le film avec le robot qui tombe amoureux, années 80', language: 'fr' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Record<string, unknown>[] };
    expect(body.items.map((i) => [i.id, i.media_type, i.reason_fr])).toEqual([
      [26_517, 'movie', 'Un ordinateur tombe amoureux'],
      [2605, 'movie', 'Un robot devenu vivant'],
    ]);
    const payload = JSON.parse(upstream.callsTo(OPENROUTER).at(-1)?.body ?? '{}') as { messages: { content: string }[]; max_tokens: number };
    expect(payload.messages[1]?.content).toContain('Description : le film avec le robot qui tombe amoureux, années 80');
    expect(payload.max_tokens).toBeLessThanOrEqual(720); // 24 titres sans raison : sortie toujours courte
    expect(quotaTakes).toEqual([
      { provider: expect.stringMatching(/^openrouter-describe:[0-9a-f]{24}$/) as unknown as string, budget: 100 },
      { provider: 'openrouter-describe', budget: 3000 },
    ]);
  });

  it('met en cache par phrase normalisée : même phrase, casse et ponctuation près, sans nouvel appel ni budget', async () => {
    reply = () => ({ items: [{ t: 'Short Circuit', y: 1986, k: 'movie', r: 'Robot' }] });
    await post({ query: 'un robot militaire devient gentil' });
    const calls = upstream.callsTo(OPENROUTER).length;
    const res = await post({ query: '  Un robot militaire devient GENTIL !' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { items: unknown[] }).items).toHaveLength(1);
    expect(upstream.callsTo(OPENROUTER).length).toBe(calls);
    expect(quotaTakes).toHaveLength(2); // compte + global, une seule fois : le cache ne compte pas
  });

  it('budget du jour épuisé : 429 ai_quota, sans appel au modèle', async () => {
    quotaOpen = false;
    const calls = upstream.callsTo(OPENROUTER).length;
    const res = await post({ query: 'une série sur des chimistes au Nouveau-Mexique' });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'ai_quota' });
    expect(upstream.callsTo(OPENROUTER).length).toBe(calls);
  });

  it('100 recherches du compte atteintes : 429 ai_quota, sans appel au modèle ni budget global (LAST-1734)', async () => {
    accountOpen = false;
    const calls = upstream.callsTo(OPENROUTER).length;
    const res = await post({ query: 'un film où un chien parle et sauve sa famille' });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'ai_quota' });
    expect(upstream.callsTo(OPENROUTER).length).toBe(calls);
    expect(quotaTakes.map((t) => t.provider)).not.toContain('openrouter-describe');
  });

  it('phrase trop courte, trop longue ou langue invalide : 400', async () => {
    expect((await post({ query: 'ab' })).status).toBe(400);
    expect((await post({ query: 'x'.repeat(201) })).status).toBe(400);
    expect((await post({ query: 'un film de robots', language: 'français' })).status).toBe(400);
    expect((await post({})).status).toBe(400);
  });

  it('le modèle ne reconnaît rien : liste vide (pas une erreur)', async () => {
    reply = () => ({ items: [] });
    const res = await post({ query: 'bonjour comment ça va aujourd hui' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [] });
  });

  it('coupe la réflexion du modèle : sinon un modèle qui réfléchit par défaut renvoie un contenu vide (LAST-1731)', async () => {
    // Modèle qui réfléchit tant qu'on ne le lui interdit pas : contenu vide, toute la réponse part en réflexion.
    raw = (payload) =>
      json({
        choices: [
          {
            message: isOff(payload.reasoning)
              ? { content: JSON.stringify({ items: [{ t: 'Short Circuit', y: 1986, k: 'movie', r: 'Robot géant' }] }) }
              : { content: null, reasoning: 'Hmm, un robot géant en dessin animé…' },
          },
        ],
      });
    const res = await post({ query: 'film avec un geant robot en dessins animé' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { items: { id: number }[] }).items.map((i) => i.id)).toEqual([2605]);
  });

  it('modèle à réflexion obligatoire (400 sur le réglage) : rappelé une fois sans le réglage', async () => {
    raw = (payload) =>
      'reasoning' in payload
        ? json({ error: { message: 'Reasoning is mandatory for this endpoint' } }, 400)
        : json({ choices: [{ message: { content: JSON.stringify({ items: [{ t: 'Short Circuit', y: 1986, k: 'movie', r: 'Robot' }] }) } }] });
    const before = upstream.callsTo(OPENROUTER).length;
    const res = await post({ query: 'un robot qui devient vivant après un orage' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { items: unknown[] }).items).toHaveLength(1);
    expect(upstream.callsTo(OPENROUTER).length).toBe(before + 2);
  });
});

function isOff(reasoning: unknown): boolean {
  return typeof reasoning === 'object' && reasoning !== null && (reasoning as { enabled?: unknown }).enabled === false;
}
