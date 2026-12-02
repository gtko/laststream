import { describe, expect, it } from 'vitest';
import { localPrint, mergePlan, type RemoteData } from '../src/sync/merge.js';
import { scrobbleDecision } from '../src/sync/scrobble.js';
import type { SyncLocalData, SyncProgressRow } from '../src/sync/store.js';
import { DEFAULT_SYNC_OPTIONS } from '../src/sync/types.js';

/* Fusion Laststream ↔ Trakt (LAST-1684) : union des vus, liste à trois voies, reprises sans écraser le plus récent. */

const NOW = '2026-12-01T12:00:00.000Z';
const empty = (): RemoteData => ({ watchedMovies: [], watchedShows: [], list: [], playback: [] });
const row = (p: Partial<SyncProgressRow>): SyncProgressRow => ({
  type: 'movie', tmdbId: 603, imdbId: null, season: 0, episode: 0, positionSec: 100, durationSec: 100, updatedAt: '2026-11-01T00:00:00.000Z', finished: true, ...p,
});
const local = (p: Partial<SyncLocalData> = {}): SyncLocalData => ({ library: [], progress: [], ...p });

describe('fusion des vus', () => {
  it('importe les vus du service et envoie les vus du profil, sans doublon', () => {
    const remote = empty();
    remote.watchedMovies.push({ ids: { tmdb: 27205, imdb: 'tt1375666' }, title: 'Inception', at: '2020-01-02T00:00:00.000Z' });
    remote.watchedShows.push({ ids: { tmdb: 1399 }, title: 'GoT', episodes: [{ season: 1, episode: 1, at: '2021-01-01T00:00:00.000Z' }, { season: 1, episode: 2, at: '2021-01-01T00:00:00.000Z' }] });
    const mine = local({
      progress: [
        row({}),
        row({ type: 'series', tmdbId: 1399, season: 1, episode: 2 }),
        row({ type: 'series', tmdbId: 1399, season: 1, episode: 3 }),
        row({ type: 'series', tmdbId: 1399, season: 1, episode: 4, finished: false }),
      ],
    });
    const plan = mergePlan(mine, remote, {}, DEFAULT_SYNC_OPTIONS, NOW);
    expect(plan.local.watched).toEqual([
      { type: 'movie', tmdbId: 27205, imdbId: 'tt1375666', episodes: [{ season: 0, episode: 0 }], watched: true, updatedAt: '2020-01-02T00:00:00.000Z' },
      { type: 'series', tmdbId: 1399, imdbId: null, episodes: [{ season: 1, episode: 1 }], watched: true, updatedAt: '2021-01-01T00:00:00.000Z' },
    ]);
    expect(plan.remote.history.movies).toEqual([{ ids: { tmdb: 603 }, at: '2026-11-01T00:00:00.000Z' }]);
    expect(plan.remote.history.shows).toEqual([{ ids: { tmdb: 1399 }, episodes: [{ season: 1, episode: 3, at: '2026-11-01T00:00:00.000Z' }] }]);
    expect(plan.counts).toMatchObject({ watchedIn: 2, watchedOut: 2 });
  });

  it('reconnaît un titre connu par IMDb seul d’un côté', () => {
    const remote = empty();
    remote.watchedMovies.push({ ids: { tmdb: 603, imdb: 'tt0133093' }, title: 'Matrix' });
    const plan = mergePlan(local({ progress: [row({ tmdbId: null, imdbId: 'tt0133093' })] }), remote, {}, DEFAULT_SYNC_OPTIONS, NOW);
    expect(plan.local.watched).toEqual([]);
    expect(plan.remote.history.movies).toEqual([]);
  });

  it('respecte l’option « historique » désactivée', () => {
    const remote = empty();
    remote.watchedMovies.push({ ids: { tmdb: 1 }, title: 'X' });
    const plan = mergePlan(local({ progress: [row({})] }), remote, {}, { ...DEFAULT_SYNC_OPTIONS, history: false }, NOW);
    expect(plan.local.watched).toEqual([]);
    expect(plan.remote.history.movies).toEqual([]);
  });
});

describe('« Ma liste » ↔ watchlist', () => {
  const lib = (tmdbId: number, type: 'movie' | 'series' = 'movie') => ({ type, tmdbId, imdbId: null, title: `T${tmdbId}`, addedAt: '2026-10-01T00:00:00.000Z' });
  const listed = (tmdb: number, type: 'movie' | 'series' = 'movie') => ({ type, ids: { tmdb }, title: `T${tmdb}` });

  it('première synchro : union des deux côtés', () => {
    const remote = empty();
    remote.list.push(listed(2), listed(3, 'series'));
    const plan = mergePlan(local({ library: [lib(1), lib(2)] }), remote, {}, DEFAULT_SYNC_OPTIONS, NOW);
    expect(plan.local.libraryAdd.map((a) => a.tmdbId)).toEqual([3]);
    expect(plan.remote.listAdd).toEqual([{ type: 'movie', ids: { tmdb: 1 } }]);
    expect(plan.localList).toEqual(['movie:tmdb:1', 'movie:tmdb:2', 'series:tmdb:3']);
    expect(plan.remoteList).toEqual(plan.localList);
  });

  it('un retrait d’un côté est retiré de l’autre', () => {
    const state = { localList: ['movie:tmdb:1', 'movie:tmdb:2'], remoteList: ['movie:tmdb:1', 'movie:tmdb:2'] };
    const remote = empty();
    remote.list.push(listed(1)); // 2 retiré sur Trakt
    const plan = mergePlan(local({ library: [lib(2)] }), remote, state, DEFAULT_SYNC_OPTIONS, NOW); // 1 retiré de Ma liste
    expect(plan.remote.listRemove).toEqual([{ type: 'movie', ids: { tmdb: 1 } }]);
    expect(plan.local.libraryRemove).toEqual([{ type: 'movie', tmdbId: 2, imdbId: null }]);
    expect(plan.localList).toEqual([]);
    expect(plan.remoteList).toEqual([]);
  });

  it('un titre vu que Trakt a retiré de sa watchlist reste dans « Ma liste »', () => {
    const state = { localList: ['movie:tmdb:2'], remoteList: ['movie:tmdb:2'] };
    const remote = empty();
    remote.watchedMovies.push({ ids: { tmdb: 2 }, title: 'T2' });
    const plan = mergePlan(local({ library: [lib(2)] }), remote, state, DEFAULT_SYNC_OPTIONS, NOW);
    expect(plan.local.libraryRemove).toEqual([]);
    expect(plan.remote.listAdd).toEqual([]);
    expect(plan.localList).toEqual(['movie:tmdb:2']);
    expect(plan.remoteList).toEqual(['movie:tmdb:2']);
    // Synchro suivante : rien ne bouge.
    const again = mergePlan(local({ library: [lib(2)], progress: [row({ tmdbId: 2 })] }), remote, { localList: plan.localList, remoteList: plan.remoteList }, DEFAULT_SYNC_OPTIONS, NOW);
    expect(again.remote.listAdd).toEqual([]);
    expect(again.local.libraryRemove).toEqual([]);
  });

  it('un titre rangé ailleurs chez le service (Simkl : en cours, terminé) n’est ni envoyé en watchlist ni retiré', () => {
    const remote = empty();
    remote.locked = [{ type: 'series', ids: { tmdb: 5 } }];
    const first = mergePlan(local({ library: [lib(5, 'series')] }), remote, {}, DEFAULT_SYNC_OPTIONS, NOW);
    expect(first.remote.listAdd).toEqual([]);
    expect(first.local.libraryRemove).toEqual([]);
    // Passé de « Plan to Watch » à « en cours » depuis la dernière synchro : reste dans « Ma liste ».
    const moved = mergePlan(local({ library: [lib(5, 'series')] }), remote, { localList: ['series:tmdb:5'], remoteList: ['series:tmdb:5'] }, DEFAULT_SYNC_OPTIONS, NOW);
    expect(moved.local.libraryRemove).toEqual([]);
    expect(moved.remote.listAdd).toEqual([]);
  });
});

describe('reprises', () => {
  it('avance une lecture plus récente sur le service, jamais un épisode vu ni une progression plus récente', () => {
    const remote = empty();
    remote.playback.push(
      { type: 'movie', ids: { tmdb: 10 }, title: 'A', progress: 50, pausedAt: '2026-11-30T00:00:00.000Z', runtimeMin: 100 },
      { type: 'movie', ids: { tmdb: 11 }, title: 'B', progress: 50, pausedAt: '2026-11-01T00:00:00.000Z', runtimeMin: 100 },
      { type: 'series', ids: { tmdb: 12 }, title: 'C', season: 1, episode: 1, progress: 40, pausedAt: '2026-11-30T00:00:00.000Z', runtimeMin: 50 },
      { type: 'movie', ids: { tmdb: 13 }, title: 'D', progress: 30, pausedAt: '2026-11-30T00:00:00.000Z', runtimeMin: null },
    );
    const mine = local({
      progress: [
        row({ tmdbId: 11, finished: false, positionSec: 10, durationSec: 6000, updatedAt: '2026-11-20T00:00:00.000Z' }),
        row({ type: 'series', tmdbId: 12, season: 1, episode: 1, finished: true }),
      ],
    });
    const plan = mergePlan(mine, remote, {}, DEFAULT_SYNC_OPTIONS, NOW);
    expect(plan.local.progress).toEqual([
      { type: 'movie', tmdbId: 10, imdbId: null, season: 0, episode: 0, positionSec: 3000, durationSec: 6000, updatedAt: '2026-11-30T00:00:00.000Z', finished: false },
    ]);
  });
});

describe('empreinte et scrobble', () => {
  it('l’empreinte change avec « Ma liste » et la progression', () => {
    const a = localPrint(local({ progress: [row({})] }));
    expect(localPrint(local({ progress: [row({})] }))).toBe(a);
    expect(localPrint(local({ progress: [row({ updatedAt: '2026-11-02T00:00:00.000Z' })] }))).not.toBe(a);
    expect(localPrint(local({ progress: [row({})], library: [{ type: 'movie', tmdbId: 1, imdbId: null, title: 'x', addedAt: NOW }] }))).not.toBe(a);
  });

  it('start au premier passage puis toutes les 10 minutes, stop quand le titre devient vu', () => {
    const ev = { type: 'movie' as const, tmdbId: 1, imdbId: null, season: 0, episode: 0, positionSec: 600, durationSec: 6000, wasFinished: false, finished: false };
    expect(scrobbleDecision(ev, undefined, 'k', 0)).toEqual({ action: 'start', progress: 10 });
    expect(scrobbleDecision(ev, { key: 'k', at: 0 }, 'k', 60_000)).toBeNull();
    expect(scrobbleDecision(ev, { key: 'k', at: 0 }, 'k', 11 * 60_000)).toEqual({ action: 'start', progress: 10 });
    expect(scrobbleDecision(ev, { key: 'autre', at: 0 }, 'k', 60_000)).toEqual({ action: 'start', progress: 10 });
    expect(scrobbleDecision({ ...ev, positionSec: 5500, finished: true }, { key: 'k', at: 0 }, 'k', 60_000)?.action).toBe('stop');
    expect(scrobbleDecision({ ...ev, positionSec: 5500, finished: true, wasFinished: true }, undefined, 'k', 0)).toBeNull();
  });
});
