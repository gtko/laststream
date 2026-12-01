/* eslint-disable @typescript-eslint/no-explicit-any -- corps JSON de tests */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type AdminRig, startAdmin } from './admin-harness.js';

/*
 * Synchro Trakt par profil (LAST-1684), de bout en bout contre un faux Trakt : identifiants posés par le propriétaire,
 * connexion par code appareil, synchro dans les deux sens, scrobble déduit de la progression, déliaison.
 */

const CLIENT_ID = 'trakt-client-id-0123456789';
const CLIENT_SECRET = 'trakt-client-secret-0123456789';

interface Call { method: string; path: string; auth: string | null; body: any }

function fakeTrakt() {
  const calls: Call[] = [];
  const state = {
    approved: false,
    watchedMovies: [{ last_watched_at: '2024-05-01T20:00:00.000Z', movie: { title: 'Inception', ids: { trakt: 1, tmdb: 27205, imdb: 'tt1375666' } } }] as any[],
    watchedShows: [] as any[],
    watchlist: [{ listed_at: '2025-01-01T00:00:00.000Z', type: 'show', show: { title: 'Severance', ids: { trakt: 2, tmdb: 95396 } } }] as any[],
    activity: 1,
  };
  const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetchFn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (url.host !== 'api.trakt.tv') return new Response('refusé', { status: 599 });
    const headers = new Headers(init?.headers);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: init?.method ?? 'GET', path: url.pathname + url.search, auth: headers.get('authorization'), body });
    if (headers.get('trakt-api-key') !== CLIENT_ID) return json({}, 403);
    const authed = headers.get('authorization') === 'Bearer acc-1';
    switch (url.pathname) {
      case '/oauth/device/code':
        return json({ device_code: 'dev-123', user_code: 'ABCD1234', verification_url: 'https://trakt.tv/activate', expires_in: 600, interval: 5 });
      case '/oauth/device/token':
        if (body.client_secret !== CLIENT_SECRET) return json({}, 401);
        return state.approved ? json({ access_token: 'acc-1', refresh_token: 'ref-1', expires_in: 86400, created_at: Math.floor(Date.now() / 1000), token_type: 'bearer', scope: 'public' }) : json({}, 400);
      case '/oauth/revoke':
        return json({});
      case '/users/settings':
        return authed ? json({ user: { username: 'cinephile' } }) : json({}, 401);
    }
    if (!authed) return json({}, 401);
    switch (url.pathname) {
      case '/sync/last_activities':
        return json({ movies: { watched_at: String(state.activity) }, episodes: {}, shows: {}, watchlist: {} });
      case '/sync/watched/movies':
        return json(state.watchedMovies);
      case '/sync/watched/shows':
        return json(state.watchedShows);
      case '/sync/watchlist/movies':
        return json(url.searchParams.get('page') === '1' ? state.watchlist.filter((w) => w.type === 'movie') : []);
      case '/sync/watchlist/shows':
        return json(url.searchParams.get('page') === '1' ? state.watchlist.filter((w) => w.type === 'show') : []);
      case '/sync/playback':
        return json([]);
      case '/sync/history':
        for (const m of body.movies ?? []) state.watchedMovies.push({ last_watched_at: m.watched_at, movie: { title: '', ids: m.ids } });
        state.activity += 1;
        return json({ added: { movies: body.movies.length } }, 201);
      case '/sync/watchlist':
        for (const m of body.movies ?? []) state.watchlist.push({ type: 'movie', movie: { title: '', ids: m.ids } });
        state.activity += 1;
        return json({}, 201);
      case '/sync/watchlist/remove':
        state.activity += 1;
        return json({});
      case '/scrobble/start':
      case '/scrobble/stop':
        return json({}, 201);
    }
    return json({}, 404);
  };
  return { calls, state, fetch: fetchFn as typeof fetch };
}

describe('synchro Trakt', () => {
  let rig: AdminRig;
  let trakt: ReturnType<typeof fakeTrakt>;
  let base: string;
  const user = <T = any>(method: string, path: string, body?: unknown) => rig.call<T>(method, `/user/profiles/${rig.owner.profile}${path}`, body === undefined ? {} : { body });

  beforeAll(async () => {
    trakt = fakeTrakt();
    rig = await startAdmin({ fetch: trakt.fetch });
    base = `/user/profiles/${rig.owner.profile}`;
  });
  afterAll(async () => {
    await rig.app.close();
  });

  it('annonce Trakt non configuré tant que le propriétaire n’a pas posé les identifiants', async () => {
    const res = await user('GET', '/sync');
    expect(res.status).toBe(200);
    expect(res.body.services.trakt).toEqual({ available: false, configured: false, link: null });
    expect((await user('POST', '/sync/trakt/device')).status).toBe(503);
  });

  it('les identifiants posés dans l’administration ne ressortent jamais', async () => {
    const elevation = await rig.elevate();
    const put = await rig.call<any>('PUT', '/admin/services', { elevation, body: { traktClientId: CLIENT_ID, traktClientSecret: CLIENT_SECRET } });
    expect(put.status).toBe(200);
    expect(JSON.stringify(put.body)).not.toContain(CLIENT_SECRET);
    expect(put.body.services.traktClientSecret).toMatchObject({ set: true, source: 'db' });
    const res = await user('GET', '/sync');
    expect(res.body.services.trakt).toMatchObject({ available: true, configured: true });
    expect(res.body.services.simkl).toMatchObject({ available: false });
  });

  it('connexion par code appareil : attente puis compte lié, jetons jamais renvoyés', async () => {
    const code = await user('POST', '/sync/trakt/device');
    expect(code.status).toBe(200);
    expect(code.body).toMatchObject({ userCode: 'ABCD1234', verificationUrl: 'https://trakt.tv/activate', interval: 5 });
    expect(code.body.pending).not.toContain('dev-123');
    expect((await user('POST', '/sync/trakt/device/poll', { pending: code.body.pending })).body).toEqual({ status: 'pending' });
    trakt.state.approved = true;
    const done = await user('POST', '/sync/trakt/device/poll', { pending: code.body.pending });
    expect(done.body).toMatchObject({ status: 'connected', link: { service: 'trakt', username: 'cinephile', options: { history: true, watchlist: true, scrobble: true, playback: true } } });
    expect(JSON.stringify(done.body)).not.toContain('acc-1');
    // Un code scellé pour un autre profil (ou altéré) est refusé.
    expect((await user('POST', '/sync/trakt/device/poll', { pending: code.body.pending.slice(0, -4) + 'AAAA' })).status).toBe(400);
  });

  it('synchronise dans les deux sens', async () => {
    // Côté Laststream : un film vu et un titre dans « À regarder plus tard ».
    await rig.call('PUT', `${base}/watched`, { body: { type: 'movie', tmdbId: 603, watched: true } });
    await rig.call('PUT', `${base}/watchlater/movie/550`, { body: { title: 'Fight Club' } });
    const run = await user('POST', '/sync/trakt/run');
    expect(run.status).toBe(200);
    expect(run.body.counts).toMatchObject({ watchedIn: 1, watchedOut: 1, listIn: 1, listOut: 1 });
    // Trakt a reçu le film vu et l'ajout à la watchlist.
    const history = trakt.calls.find((c) => c.path === '/sync/history');
    expect(history?.body.movies).toEqual([{ ids: { tmdb: 603 }, watched_at: expect.any(String) }]);
    expect(trakt.calls.find((c) => c.path === '/sync/watchlist')?.body.movies).toEqual([{ ids: { tmdb: 550 } }]);
    // Laststream a reçu Inception (vu) et Severance (À regarder plus tard).
    const watched = await rig.call<any>('GET', `${base}/watched`);
    expect(watched.body.items.map((i: any) => i.tmdbId).sort()).toEqual([27205, 603]);
    const library = await rig.call<any>('GET', `${base}/watchlater`);
    expect(library.body.items.map((i: any) => i.tmdbId).sort()).toEqual([550, 95396]);
    // La bibliothèque est une collection à part : la watchlist n'y entre pas.
    expect((await rig.call<any>('GET', `${base}/library`)).body.items).toEqual([]);
    // Sans changement d'un côté ni de l'autre, la synchro suivante s'arrête tôt.
    const again = await user('POST', '/sync/trakt/run');
    expect(again.body.unchanged).toBe(true);
    expect((await user('GET', '/sync')).body.services.trakt.link.lastSyncAt).toEqual(expect.any(String));
  });

  it('scrobble déduit de la progression : start pendant la lecture, stop quand le film est vu', async () => {
    await rig.call('PUT', `${base}/progress`, { body: { type: 'movie', tmdbId: 680, positionSec: 600, durationSec: 6000 } });
    await expect.poll(() => trakt.calls.filter((c) => c.path === '/scrobble/start').length).toBe(1);
    expect(trakt.calls.find((c) => c.path === '/scrobble/start')?.body).toEqual({ movie: { ids: { tmdb: 680 } }, progress: 10 });
    // 10 s plus tard : pas de nouveau « start ».
    await rig.call('PUT', `${base}/progress`, { body: { type: 'movie', tmdbId: 680, positionSec: 610, durationSec: 6000 } });
    await rig.call('PUT', `${base}/progress`, { body: { type: 'movie', tmdbId: 680, positionSec: 5800, durationSec: 6000 } });
    await expect.poll(() => trakt.calls.filter((c) => c.path === '/scrobble/stop').length).toBe(1);
    expect(trakt.calls.filter((c) => c.path === '/scrobble/start').length).toBe(1);
  });

  it('options et déliaison (avec révocation)', async () => {
    const patch = await user('PATCH', '/sync/trakt', { options: { scrobble: false } });
    expect(patch.body.link.options).toEqual({ history: true, watchlist: true, scrobble: false, playback: true });
    expect((await user('DELETE', '/sync/trakt')).status).toBe(204);
    expect(trakt.calls.some((c) => c.path === '/oauth/revoke')).toBe(true);
    expect((await user('GET', '/sync')).body.services.trakt.link).toBeNull();
    expect((await user('POST', '/sync/trakt/run')).status).toBe(404);
  });
});
