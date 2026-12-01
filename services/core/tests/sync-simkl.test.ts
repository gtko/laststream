/* eslint-disable @typescript-eslint/no-explicit-any -- corps JSON de tests */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type AdminRig, startAdmin } from './admin-harness.js';

/*
 * Synchro Simkl par profil (LAST-1684), de bout en bout contre un faux Simkl : application sans secret (type « TV,
 * devices & command line »), connexion par code PIN, « Plan to Watch » ↔ « À regarder plus tard », titres rangés ailleurs laissés en
 * place, retrait prudent, scrobble, déliaison.
 */

const CLIENT_ID = 'simkl-client-id-0123456789';

interface Call { method: string; path: string; query: URLSearchParams; headers: Headers; body: any }

function fakeSimkl() {
  const calls: Call[] = [];
  const state = {
    approved: false,
    items: {
      movies: [{ status: 'completed', last_watched_at: '2024-05-01T20:00:00Z', movie: { title: 'Inception', ids: { simkl: 1, tmdb: '27205', imdb: 'tt1375666' } } }],
      shows: [
        { status: 'plantowatch', added_to_watchlist_at: '2025-01-01T00:00:00Z', show: { title: 'Severance', ids: { simkl: 2, tmdb: '95396' } } },
        {
          status: 'watching', show: { title: 'Breaking Bad', ids: { simkl: 3, tmdb: '1396' } },
          seasons: [{ number: 1, episodes: [{ number: 1, watched_at: '2023-01-01T00:00:00Z' }, { number: 2, watched_at: '2023-01-02T00:00:00Z' }] }],
        },
      ],
      anime: null,
    } as Record<string, any[] | null>,
    activity: 1,
  };
  const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetchFn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (url.host !== 'api.simkl.com') return new Response('refusé', { status: 599 });
    const headers = new Headers(init?.headers);
    const raw = init?.body ? String(init.body) : '';
    const body = headers.get('content-type')?.includes('x-www-form-urlencoded') ? Object.fromEntries(new URLSearchParams(raw)) : raw ? JSON.parse(raw) : undefined;
    calls.push({ method: init?.method ?? 'GET', path: url.pathname, query: url.searchParams, headers, body });
    if (url.pathname.startsWith('/oauth2/')) {
      if (body.client_id !== CLIENT_ID) return json({ error: 'invalid_client' }, 401);
      switch (url.pathname) {
        case '/oauth2/device':
          return json({ device_code: 'dev-123', user_code: 'BDWP-HQPK', verification_uri: 'https://simkl.com/pin', verification_uri_complete: 'https://simkl.com/pin?user_code=BDWP-HQPK', expires_in: 900, interval: 5 });
        case '/oauth2/token':
          return state.approved
            ? json({ access_token: 'simkl_at_1', token_type: 'Bearer', expires_in: 604800, refresh_token: 'simkl_rt_1', scope: 'media:read media:write' })
            : json({ error: 'authorization_pending' }, 400);
        case '/oauth2/revoke':
          return new Response(null, { status: 200 });
      }
    }
    if (headers.get('simkl-api-key') !== CLIENT_ID || url.searchParams.get('app-name') !== 'laststream') return json({ error: 'client_id_failed' }, 412);
    if (headers.get('authorization') !== 'Bearer simkl_at_1') return json({ error: 'user_token_failed' }, 401);
    switch (url.pathname) {
      case '/users/settings':
        return json({ user: { name: 'cinephile' }, account: { id: 42 } });
      case '/sync/activities':
        return json({ all: String(state.activity) });
      case '/sync/all-items/':
        return json(state.items);
      case '/sync/playback':
        return json([]);
      case '/sync/history':
      case '/sync/add-to-list':
      case '/sync/history/remove':
        state.activity += 1;
        if (url.pathname === '/sync/add-to-list') for (const m of body.movies ?? []) state.items.movies!.push({ status: 'plantowatch', movie: { title: '', ids: m.ids } });
        if (url.pathname === '/sync/history') for (const m of body.movies ?? []) state.items.movies!.push({ status: 'completed', movie: { title: '', ids: m.ids } });
        if (url.pathname === '/sync/history/remove') state.items.shows = state.items.shows!.filter((s) => !(body.shows ?? []).some((r: any) => String(r.ids.tmdb) === s.show.ids.tmdb));
        return json({}, 201);
      case '/scrobble/start':
      case '/scrobble/stop':
        return json({}, 201);
    }
    return json({}, 404);
  };
  return { calls, state, fetch: fetchFn as typeof fetch };
}

describe('synchro Simkl', () => {
  let rig: AdminRig;
  let simkl: ReturnType<typeof fakeSimkl>;
  let base: string;
  const user = <T = any>(method: string, path: string, body?: unknown) => rig.call<T>(method, `/user/profiles/${rig.owner.profile}${path}`, body === undefined ? {} : { body });

  beforeAll(async () => {
    simkl = fakeSimkl();
    rig = await startAdmin({ fetch: simkl.fetch });
    base = `/user/profiles/${rig.owner.profile}`;
  });
  afterAll(async () => {
    await rig.app.close();
  });

  it('un identifiant client suffit (application Simkl sans secret)', async () => {
    expect((await user('GET', '/sync')).body.services.simkl).toEqual({ available: false, configured: false, link: null });
    const elevation = await rig.elevate();
    expect((await rig.call<any>('PUT', '/admin/services', { elevation, body: { simklClientId: CLIENT_ID } })).status).toBe(200);
    expect((await user('GET', '/sync')).body.services.simkl).toMatchObject({ available: true, configured: true });
  });

  it('connexion par code PIN, sans secret envoyé ni jeton renvoyé', async () => {
    const code = await user('POST', '/sync/simkl/device');
    expect(code.status).toBe(200);
    expect(code.body).toMatchObject({ userCode: 'BDWP-HQPK', verificationUrl: 'https://simkl.com/pin', verificationUrlComplete: 'https://simkl.com/pin?user_code=BDWP-HQPK' });
    expect(simkl.calls.find((c) => c.path === '/oauth2/device')?.body).toEqual({ client_id: CLIENT_ID, scope: 'media:read media:write' });
    expect((await user('POST', '/sync/simkl/device/poll', { pending: code.body.pending })).body).toEqual({ status: 'pending' });
    simkl.state.approved = true;
    const done = await user('POST', '/sync/simkl/device/poll', { pending: code.body.pending });
    expect(done.body).toMatchObject({ status: 'connected', link: { service: 'simkl', username: 'cinephile' } });
    expect(JSON.stringify(done.body)).not.toContain('simkl_at_1');
    expect(simkl.calls.filter((c) => c.path === '/oauth2/token').every((c) => !('client_secret' in c.body))).toBe(true);
  });

  it('synchronise vus et « Plan to Watch », sans toucher aux titres rangés ailleurs', async () => {
    await rig.call('PUT', `${base}/watched`, { body: { type: 'movie', tmdbId: 603, watched: true } });
    await rig.call('PUT', `${base}/watchlater/movie/550`, { body: { title: 'Fight Club' } });
    await rig.call('PUT', `${base}/watchlater/series/1396`, { body: { title: 'Breaking Bad' } });
    const run = await user('POST', '/sync/simkl/run');
    expect(run.status).toBe(200);
    expect(run.body.counts).toMatchObject({ watchedIn: 3, watchedOut: 1, listIn: 1, listOut: 1, listRemovedIn: 0 });
    expect(simkl.calls.find((c) => c.path === '/sync/history')?.body).toEqual({ movies: [{ ids: { tmdb: 603 }, watched_at: expect.any(String) }] });
    // Breaking Bad est « en cours » sur Simkl : il n'est pas renvoyé en « Plan to Watch ».
    expect(simkl.calls.find((c) => c.path === '/sync/add-to-list')?.body).toEqual({ movies: [{ to: 'plantowatch', ids: { tmdb: 550 } }], shows: [] });
    const library = await rig.call<any>('GET', `${base}/watchlater`);
    expect(library.body.items.map((i: any) => i.tmdbId).sort((a: number, b: number) => a - b)).toEqual([550, 1396, 95396]);
    const watched = await rig.call<any>('GET', `${base}/watched`);
    expect(watched.body.items.map((i: any) => i.tmdbId)).toEqual(expect.arrayContaining([603, 27205, 1396]));
    expect((await user('POST', '/sync/simkl/run')).body.unchanged).toBe(true);
  });

  it('un retrait de « À regarder plus tard » retire le titre de « Plan to Watch » s’il n’a aucun visionnage', async () => {
    await rig.call('DELETE', `${base}/watchlater/series/95396`);
    await rig.call('DELETE', `${base}/watchlater/series/1396`);
    const run = await user('POST', '/sync/simkl/run');
    expect(run.status).toBe(200);
    const removes = simkl.calls.filter((c) => c.path === '/sync/history/remove');
    // Severance seulement : Breaking Bad n'est pas en « Plan to Watch » et a des épisodes vus.
    expect(removes.map((c) => c.body)).toEqual([{ movies: [], shows: [{ ids: { tmdb: 95396 } }] }]);
  });

  it('scrobble pendant la lecture', async () => {
    await rig.call('PUT', `${base}/progress`, { body: { type: 'movie', tmdbId: 680, positionSec: 600, durationSec: 6000 } });
    await expect.poll(() => simkl.calls.filter((c) => c.path === '/scrobble/start').length).toBe(1);
    expect(simkl.calls.find((c) => c.path === '/scrobble/start')?.body).toEqual({ progress: 10, movie: { ids: { tmdb: 680 } } });
  });

  it('déliaison avec révocation', async () => {
    expect((await user('DELETE', '/sync/simkl')).status).toBe(204);
    expect(simkl.calls.some((c) => c.path === '/oauth2/revoke')).toBe(true);
    expect((await user('GET', '/sync')).body.services.simkl.link).toBeNull();
  });
});
