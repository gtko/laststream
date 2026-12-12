import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { announceToOwnDevices } from '../src/user/own-progress-live.js';
import type { SocialEvent } from '../src/user/social-v2-events.js';
import { liveEnvelopes } from '../src/user/social-v2-live.js';
import { type RunningApp, startApp } from './lt-harness.js';
import { type Acting, type Cast, castOf, HOOK_TIMEOUT_MS } from './social-v2-harness.js';
import { request } from './user-harness.js';

/** Reprise synchronisée : une progression écrite sur un appareil part en direct vers les autres appareils du même profil. */

const emitted: Array<{ pids: string[]; event: SocialEvent }> = [];
let app: RunningApp;
let cast: Cast;

beforeEach(async () => {
  emitted.length = 0;
  app = await startApp({ extra: { socialEvents: (pids, event) => { emitted.push({ pids: [...pids], event }); } } });
  cast = await castOf(app);
  emitted.length = 0;
}, HOOK_TIMEOUT_MS);

afterEach(async () => {
  await app.close();
});

const put = (who: Acting, body: Record<string, unknown>) =>
  request(app, 'PUT', `/user/profiles/${who.profile}/progress`, { token: who.token, body });
const own = (t: SocialEvent['t']) => emitted.filter((e) => e.event.t === t);

describe('PUT /profiles/:id/progress → appareils du profil', () => {
  it('épisode : trame « progress » adressée au seul pid du profil, avec la position enregistrée', async () => {
    expect((await put(cast.alice, { type: 'series', tmdbId: 1399, season: 2, episode: 7, positionSec: 52, durationSec: 3400 })).status).toBe(200);
    const sent = own('progress');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.pids).toEqual([cast.alice.pid]);
    expect(sent[0]?.event).toMatchObject({ t: 'progress', item: { type: 'series', tmdbId: 1399, season: 2, episode: 7, positionSec: 52, durationSec: 3400, finished: false } });
  });

  it('film : saison et épisode nuls, aucun identifiant interne dans la trame', async () => {
    await put(cast.bob, { type: 'movie', tmdbId: 603, positionSec: 600, durationSec: 8000 });
    const ev = own('progress')[0]?.event;
    expect(ev).toBeDefined();
    const frame = JSON.parse(liveEnvelopes([cast.bob.pid], ev as SocialEvent)[0]?.frame ?? 'null') as { item: Record<string, unknown> };
    expect(Object.keys(frame.item).sort()).toEqual(['durationSec', 'episode', 'finished', 'positionSec', 'season', 'tmdbId', 'type', 'updatedAt']);
    expect(frame.item).toMatchObject({ season: null, episode: null, positionSec: 600 });
  });

  it('profil enfant (sans pid) et titre sans identifiant TMDB : aucune trame', async () => {
    await put(cast.kid, { type: 'movie', tmdbId: 603, positionSec: 600, durationSec: 8000 });
    await put(cast.alice, { type: 'movie', imdbId: 'tt0133093', positionSec: 600, durationSec: 8000 });
    expect(own('progress')).toEqual([]);
  });

  it('reprise importée d’un autre service : pas d’annonce', async () => {
    await put(cast.alice, { type: 'movie', tmdbId: 603, positionSec: 600, durationSec: 8000, imported: true });
    expect(own('progress')).toEqual([]);
  });
});

describe('DELETE /profiles/:id/continue → appareils du profil', () => {
  it('trame « continue_hidden » vers le pid du profil', async () => {
    await put(cast.alice, { type: 'movie', tmdbId: 603, positionSec: 600, durationSec: 8000 });
    const res = await request(app, 'DELETE', `/user/profiles/${cast.alice.profile}/continue/movie/603`, { token: cast.alice.token });
    expect(res.status).toBe(204);
    const sent = own('continue_hidden');
    expect(sent).toEqual([{ pids: [cast.alice.pid], event: { t: 'continue_hidden', type: 'movie', tmdbId: 603 } }]);
    expect(liveEnvelopes([cast.alice.pid], sent[0]!.event)[0]?.frame).toBe('{"t":"continue_hidden","type":"movie","tmdbId":603}');
  });
});

describe('announceToOwnDevices', () => {
  it('sans gestionnaire temps réel (serveur auto-hébergé) : rien, sans même chercher le profil', async () => {
    const backend = { socialV2: () => { throw new Error('ne doit pas être appelé'); } };
    await expect(announceToOwnDevices(backend as never, {} as never, { id: 'p', accountId: 'a' }, { t: 'continue_hidden', type: 'movie', tmdbId: 1 })).resolves.toBeUndefined();
  });
});
