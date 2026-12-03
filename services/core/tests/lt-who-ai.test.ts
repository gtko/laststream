// « Demander à l'IA » en pause (LAST-1733) : image envoyée au modèle de vision, réponse enrichie par TMDB, cache et limites.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fakeLookup, json, mockUpstream, type MockUpstream, postJson, startApp, type RunningApp, fullToken } from './lt-harness.js';

const OPENROUTER = 'https://openrouter.ai/api/v1/chat/completions';
let reply: () => unknown = () => ({});
let quotaOpen: (provider: string, period: string) => boolean = () => true;
const quotaTakes: { provider: string; budget: number; period: string }[] = [];
let upstream: MockUpstream;
let app: RunningApp;

beforeAll(async () => {
  upstream = mockUpstream({
    [OPENROUTER]: () => json({ choices: [{ message: { content: JSON.stringify(reply()) } }] }),
    'https://api.themoviedb.org/3/person/7': () => json({ id: 7, name: 'John Candy', profile_path: '/candy.jpg', birthday: '1950-10-31', deathday: '1994-03-04' }),
    'https://api.themoviedb.org/3/search/person': () => json({ results: [{ id: 9 }] }),
    'https://api.themoviedb.org/3/person/9': () => json({ id: 9, name: 'Hors Casting', profile_path: null, birthday: null, deathday: null }),
  });
  app = await startApp({
    fetch: upstream.fetch,
    lookupHost: fakeLookup(),
    extra: { mdblistQuota: { take: (provider, budget, period = 'day') => { quotaTakes.push({ provider, budget, period }); return Promise.resolve(quotaOpen(provider, period)); } } },
  });
});
afterAll(async () => { await app.close(); });
beforeEach(() => { quotaTakes.length = 0; quotaOpen = () => true; });

const IMAGE = 'data:image/jpeg;base64,' + 'A'.repeat(400);
let time = 100;
const body = (extra: Record<string, unknown> = {}) => ({
  image: IMAGE, tmdbId: 771, type: 'movie', time: time++, language: 'fr-FR', title: 'Maman, j’ai raté l’avion !',
  cast: [{ id: 7, name: 'John Candy', role: 'Gus Polinski' }, { id: 8, name: 'John Heard', role: 'Peter' }],
  local: [{ x: 0.6, y: 0.2, w: 0.1, h: 0.2, name: 'John Candy', pct: 53 }],
  face: { x: 0.6, y: 0.2, w: 0.1, h: 0.2 },
  ...extra,
});
interface Answer { actor?: Record<string, unknown>; character?: unknown; otherRole?: unknown; trivia?: unknown[]; model?: string }
interface Payload { model: string; reasoning: unknown; max_tokens: number; messages: { content?: { text?: string; image_url?: { url: string } }[] }[] }
const post = (b: unknown): Promise<Response> => fetch(`${app.baseUrl}/${fullToken()}/lt/who-ai`, postJson(b));

describe('lt/who-ai', () => {
  it('envoie image, casting et résultat local au modèle, puis complète avec la fiche TMDB (dates, âge, photo)', async () => {
    reply = () => ({ ok: true, castId: 7, actor: 'John Candy', actorNote: 'Humoriste canadien', character: 'Gus Polinski', characterNote: 'Le roi de la polka', otherRole: { title: 'Rasta Rockett', year: 1993 }, trivia: ['Tourné en une journée.', 'Répliques improvisées.', 'Une de trop.'], intro: 'L’appli a vu juste.' });
    const res = await post(body());
    expect(res.status).toBe(200);
    const a = (await res.json()) as Answer;
    expect(a.actor).toMatchObject({ id: 7, name: 'John Candy', profilePath: '/candy.jpg', birthday: '1950-10-31', deathday: '1994-03-04', age: 43 });
    expect(a.character).toEqual({ name: 'Gus Polinski', note: 'Le roi de la polka' });
    expect(a.otherRole).toEqual({ title: 'Rasta Rockett', year: 1993 });
    expect(a.trivia).toHaveLength(2);
    expect(a.model).toBe('google/gemini-4-hydrogen');
    const payload = JSON.parse(upstream.callsTo(OPENROUTER).at(-1)?.body ?? '{}') as Payload;
    expect(payload.model).toBe('google/gemini-4-hydrogen');
    expect(payload.reasoning).toEqual({ effort: 'low' });
    expect(payload.max_tokens).toBeLessThanOrEqual(1200);
    const user = payload.messages[1]?.content ?? [];
    expect(user[0]?.text).toContain('7 : John Candy, Gus Polinski');
    expect(user[0]?.text).toContain('John Candy (53 %)');
    expect(user[1]?.image_url?.url).toBe(IMAGE);
    // Mois du compte (plafond de 2 € par an), jour du compte, puis budget global du jour.
    expect(quotaTakes.map((q) => [q.budget, q.period])).toEqual([[25, 'month'], [5, 'day'], [1000, 'day']]);
    expect(quotaTakes[0]?.provider).toBe(quotaTakes[1]?.provider);
  });

  it('même titre, même instant : réponse en cache, sans nouvel appel ni quota', async () => {
    reply = () => ({ ok: true, castId: 7, actor: 'John Candy', intro: 'ok', trivia: [] });
    const b = body();
    await post(b);
    const calls = upstream.callsTo(OPENROUTER).length;
    quotaTakes.length = 0;
    expect((await post({ ...b, time: (b.time as number) + 0.2 })).status).toBe(200);
    expect(upstream.callsTo(OPENROUTER).length).toBe(calls);
    expect(quotaTakes).toEqual([]);
  });

  it('dessin animé (LAST-1719) : le modèle cherche le personnage et sa voix, pas un visage de comédien', async () => {
    reply = () => ({ ok: true, castId: 7, actor: 'John Candy', actorNote: 'Sa voix', character: 'Aang', intro: 'C’est Aang.' });
    const a = (await (await post(body({ animated: true, local: [], face: null }))).json()) as Answer;
    expect(a.character).toMatchObject({ name: 'Aang' });
    const text = (JSON.parse(upstream.callsTo(OPENROUTER).at(-1)?.body ?? '{}') as Payload).messages[1]?.content?.[0]?.text ?? '';
    expect(text).toContain('Œuvre d’animation');
    await post(body());
    const live = (JSON.parse(upstream.callsTo(OPENROUTER).at(-1)?.body ?? '{}') as Payload).messages[1]?.content?.[0]?.text ?? '';
    expect(live).not.toContain('Œuvre d’animation');
  });

  it('acteur hors casting : cherché par son nom ; identifiant inconnu du casting ignoré', async () => {
    reply = () => ({ ok: true, castId: 999, actor: 'Hors Casting', intro: 'Figurant connu.' });
    const a = (await (await post(body())).json()) as Answer;
    expect(a.actor).toMatchObject({ id: 9, name: 'Hors Casting', age: null });
  });

  it('personne de reconnaissable : ok false avec la raison', async () => {
    reply = () => ({ ok: false, intro: 'Visage de dos.' });
    expect(await (await post(body())).json()).toEqual({ ok: false, intro: 'Visage de dos.', model: 'google/gemini-4-hydrogen' });
  });

  it('limite du jour du compte atteinte : 429 ai_quota sans appel au modèle', async () => {
    quotaOpen = (p, period) => p === 'openrouter-who' || period === 'month';
    const calls = upstream.callsTo(OPENROUTER).length;
    const res = await post(body());
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'ai_quota' });
    expect(upstream.callsTo(OPENROUTER).length).toBe(calls);
  });

  it('limite du mois du compte atteinte : 429 ai_quota_month, sans entamer le jour ni appeler le modèle', async () => {
    quotaOpen = (_p, period) => period !== 'month';
    const calls = upstream.callsTo(OPENROUTER).length;
    const res = await post(body());
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'ai_quota_month' });
    expect(quotaTakes.map((q) => q.period)).toEqual(['month']);
    expect(upstream.callsTo(OPENROUTER).length).toBe(calls);
  });

  it('réflexion : coupée pour Flash Lite, au plus bas pour les modèles qui l’imposent', async () => {
    const { reasoningFor } = await import('../src/lt/who-ai.js');
    expect(reasoningFor('google/gemini-3.1-flash-lite')).toEqual({ enabled: false });
    expect(reasoningFor('google/gemini-4-hydrogen')).toEqual({ effort: 'low' });
    expect(reasoningFor('google/gemini-3.1-pro-preview')).toEqual({ effort: 'low' });
  });

  it('image absente, trop lourde ou d’un autre format : 400', async () => {
    expect((await post(body({ image: '' }))).status).toBe(400);
    expect((await post(body({ image: 'data:image/png;base64,AAAA' }))).status).toBe(400);
    expect((await post(body({ image: 'data:image/jpeg;base64,' + 'A'.repeat(61_000) }))).status).toBe(400);
    expect((await post(body({ tmdbId: 'x' }))).status).toBe(400);
  });
});
