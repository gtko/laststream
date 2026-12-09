// Date prévue d'un doublage : modèle avec recherche web, réponse vérifiée, cache partagé et limites par compte.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dubAnswerOf } from '../src/lt/dub-date.js';
import { fakeLookup, json, mockUpstream, type MockUpstream, postJson, startApp, type RunningApp, fullToken } from './lt-harness.js';

const OPENROUTER = 'https://openrouter.ai/api/v1/chat/completions';
let reply: () => unknown = () => ({});
let quotaOpen: (provider: string, period: string) => boolean = () => true;
const quotaTakes: { provider: string; budget: number; period: string }[] = [];
let upstream: MockUpstream;
let app: RunningApp;

beforeAll(async () => {
  upstream = mockUpstream({ [OPENROUTER]: () => json({ choices: [{ message: { content: JSON.stringify(reply()) } }] }) });
  app = await startApp({
    fetch: upstream.fetch,
    lookupHost: fakeLookup(),
    extra: { mdblistQuota: { take: (provider, budget, period = 'day') => { quotaTakes.push({ provider, budget, period }); return Promise.resolve(quotaOpen(provider, period)); } } },
  });
});
afterAll(async () => { await app.close(); });
beforeEach(() => { quotaTakes.length = 0; quotaOpen = () => true; });

const day = (offset: number) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
let firstEp = 8;
const body = (extra: Record<string, unknown> = {}) => ({
  tmdbId: 73223, lang: 'fr', title: 'Black Clover', originalTitle: 'ブラッククローバー',
  episodes: [{ season: 2, episode: firstEp, airDate: day(-17), name: 'Cœur démoniaque' }, { season: 2, episode: firstEp + 1, airDate: day(-10), name: 'Suite' }],
  ...extra,
});
interface Payload { model: string; plugins: unknown; reasoning: unknown; messages: { content: string }[] }
const post = (b: unknown): Promise<Response> => fetch(`${app.baseUrl}/${fullToken()}/lt/dub-date`, postJson(b));

describe('lt/dub-date', () => {
  it('pose la question avec recherche Google native et rend les dates vérifiées', async () => {
    firstEp = 8;
    reply = () => ({ ok: true, platform: 'Crunchyroll', episodes: [{ season: 2, episode: 8, date: day(11), sure: true }, { season: 2, episode: 9, date: day(18), sure: false }, { season: 2, episode: 40, date: day(20) }], source: 'https://www.dexerto.fr/black-clover-vf', note: 'Simuldub, un épisode par semaine.' });
    const res = await post(body());
    expect(res.status).toBe(200);
    const a = (await res.json()) as { ok: boolean; episodes: unknown[]; platform: string; source: string; model: string };
    expect(a.ok).toBe(true);
    expect(a.episodes).toEqual([{ season: 2, episode: 8, date: day(11), sure: true }, { season: 2, episode: 9, date: day(18), sure: false }]);
    expect(a.platform).toBe('Crunchyroll');
    expect(a.model).toBe('google/gemini-4-hydrogen');
    const payload = JSON.parse(upstream.callsTo(OPENROUTER).at(-1)?.body ?? '{}') as Payload;
    expect(payload.plugins).toEqual([{ id: 'web', engine: 'native', max_results: 5 }]);
    expect(payload.reasoning).toEqual({ effort: 'low' });
    expect(payload.messages[1]?.content).toContain('S2 E8');
    expect(payload.messages[1]?.content).toContain('français (VF)');
    expect(quotaTakes.map((q) => [q.budget, q.period])).toEqual([[6, 'month'], [200, 'day']]);
  });

  it('même série, même épisode, même langue : cache partagé, sans appel ni quota', async () => {
    firstEp = 20;
    reply = () => ({ ok: true, episodes: [{ season: 2, episode: 20, date: day(3) }], source: 'https://example.org/a' });
    await post(body());
    const calls = upstream.callsTo(OPENROUTER).length;
    quotaTakes.length = 0;
    expect((await post(body())).status).toBe(200);
    expect(upstream.callsTo(OPENROUTER).length).toBe(calls);
    expect(quotaTakes).toEqual([]);
  });

  it('limite du mois du compte : 429 ai_quota_month, sans appel', async () => {
    firstEp = 30;
    quotaOpen = (_p, period) => period !== 'month';
    const calls = upstream.callsTo(OPENROUTER).length;
    const res = await post(body());
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error?: string }).error).toBe('ai_quota_month');
    expect(upstream.callsTo(OPENROUTER).length).toBe(calls);
  });

  it('requête invalide : 400', async () => {
    expect((await post(body({ lang: 'ja' }))).status).toBe(400);
    expect((await post(body({ episodes: [] }))).status).toBe(400);
    expect((await post(body({ tmdbId: 'abc' }))).status).toBe(400);
  });
});

describe('dubAnswerOf', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  const r = { episodes: [{ season: 2, episode: 8, airDate: '', name: '' }] };
  it('sans source https, ou sans date valable : pas de prédiction', () => {
    expect(dubAnswerOf(JSON.stringify({ ok: true, episodes: [{ season: 2, episode: 8, date: '2026-12-19' }] }), r, now, 'm').ok).toBe(false);
    expect(dubAnswerOf(JSON.stringify({ ok: true, episodes: [{ season: 2, episode: 8, date: '2026-12-19' }], source: 'http://x.fr' }), r, now, 'm').ok).toBe(false);
    expect(dubAnswerOf(JSON.stringify({ ok: true, episodes: [{ season: 2, episode: 8, date: '2029-01-01' }], source: 'https://x.fr' }), r, now, 'm').ok).toBe(false);
    expect(dubAnswerOf(JSON.stringify({ ok: true, episodes: [{ season: 2, episode: 8, date: '19/12' }], source: 'https://x.fr' }), r, now, 'm').ok).toBe(false);
    expect(dubAnswerOf(JSON.stringify({ ok: false, note: 'Pas d’annonce' }), r, now, 'm')).toMatchObject({ ok: false, note: 'Pas d’annonce' });
  });
  it('doublon d’épisode ignoré ; réponse illisible : erreur', () => {
    const a = dubAnswerOf(JSON.stringify({ ok: true, episodes: [{ season: 2, episode: 8, date: '2026-12-19' }, { season: 2, episode: 8, date: '2026-12-26' }], source: 'https://x.fr' }), r, now, 'm');
    expect(a.episodes).toEqual([{ season: 2, episode: 8, date: '2026-12-19', sure: true }]);
    expect(() => dubAnswerOf('pas du json', r, now, 'm')).toThrow();
    expect(() => dubAnswerOf('[1]', r, now, 'm')).toThrow();
  });
});
