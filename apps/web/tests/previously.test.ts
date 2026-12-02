import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  watched: [] as Array<{ season: number; episode: number }>,
  lastWatchedAt: 0,
  cont: [] as Array<{ key: string; updatedAt: number; suggested?: boolean }>,
}));
vi.mock('../src/data/userStore', () => ({
  userStore: {
    watchedEpisodes: () => h.watched,
    watchedTitle: () => (h.lastWatchedAt ? { lastWatchedAt: h.lastWatchedAt } : null),
    continueWatching: () => h.cont,
    currentProfile: () => ({ id: 'p1' }),
  },
}));

import { buildRecap, firstSentences } from '../src/data/previously';
import { lastActivity, markPrevSeen, pauseDays, prevDue, watchedBefore } from '../src/data/prevDue';

const DAY = 864e5;
const NOW = Date.UTC(2026, 11, 2, 20);
const ep = (n: number, overview = `Synopsis ${n}.`) => ({ episode_number: n, name: `Épisode ${n}`, overview });

describe('« Précédemment » : résumé fait des synopsis (LAST-1724)', () => {
  it('s’arrête avant l’épisode à reprendre et ne montre rien de la suite', () => {
    const recap = buildRecap([{ season: 2, overview: 'Saison 2…', episodes: [ep(1), ep(2), ep(3), ep(4), ep(5), ep(6)] }], { season: 2, episode: 5 });
    expect(recap?.last).toMatchObject({ season: 2, episode: 4, text: 'Synopsis 4.' });
    expect(recap?.before.map((e) => e.episode)).toEqual([1, 2, 3]);
    expect(JSON.stringify(recap)).not.toMatch(/Synopsis [56]|Épisode [56]/);
  });

  it('remonte à la saison précédente et la résume en bref', () => {
    const recap = buildRecap(
      [
        { season: 1, overview: 'La saison 1 entière. Très longue.', episodes: [ep(1), ep(2), ep(3), ep(4)] },
        { season: 2, overview: 'Saison 2 : à ne pas montrer.', episodes: [ep(1), ep(2), ep(3)] },
      ],
      { season: 2, episode: 2 },
    );
    expect(recap?.last).toMatchObject({ season: 2, episode: 1 });
    expect(recap?.before.map((e) => [e.season, e.episode])).toEqual([[1, 2], [1, 3], [1, 4]]);
    // La saison 1 est déjà détaillée par ses derniers épisodes : pas de « en bref » ; celle en cours jamais.
    expect(recap?.briefs).toEqual([]);
    const later = buildRecap(
      [
        { season: 1, overview: 'La saison 1 entière.', episodes: [ep(1), ep(2)] },
        { season: 2, overview: 'Saison 2.', episodes: [ep(1), ep(2), ep(3), ep(4), ep(5), ep(6)] },
      ],
      { season: 2, episode: 6 },
    );
    expect(later?.briefs).toEqual([{ season: 1, text: 'La saison 1 entière.' }]);
  });

  it('rien avant le premier épisode, ni sans aucun synopsis', () => {
    expect(buildRecap([{ season: 1, overview: '', episodes: [ep(1), ep(2)] }], { season: 1, episode: 1 })).toBeNull();
    expect(buildRecap([{ season: 1, overview: '', episodes: [ep(1, ''), ep(2, '')] }], { season: 1, episode: 3 })).toBeNull();
  });

  it('raccourcit aux premières phrases', () => {
    expect(firstSentences('Une. Deux. Trois.', 100)).toBe('Une. Deux. Trois.');
    expect(firstSentences('Première phrase assez longue. Seconde phrase qui déborde vraiment.', 40)).toBe('Première phrase assez longue.');
    expect(firstSentences('un mot puis un autre mot puis encore', 20)).toBe('un mot puis un…');
  });
});

describe('« Précédemment » : quand le proposer', () => {
  beforeEach(() => {
    localStorage.clear();
    h.watched = [{ season: 1, episode: 1 }, { season: 1, episode: 2 }];
    h.lastWatchedAt = NOW - 30 * DAY;
    h.cont = [];
  });

  it('après au moins 3 semaines de pause, s’il y a un épisode vu avant', () => {
    expect(prevDue('tv:1', 1, 3, NOW)).toBe(true);
    expect(prevDue('tv:1', 1, 1, NOW)).toBe(false);
    h.lastWatchedAt = NOW - 10 * DAY;
    expect(prevDue('tv:1', 1, 3, NOW)).toBe(false);
  });

  it('une reprise récente compte comme activité ; date inconnue : pas proposé de lui-même', () => {
    h.cont = [{ key: 'tv:1', updatedAt: NOW - 2 * DAY }];
    expect(lastActivity('tv:1')).toBe(NOW - 2 * DAY);
    expect(prevDue('tv:1', 1, 3, NOW)).toBe(false);
    h.cont = [];
    h.lastWatchedAt = 0;
    expect(pauseDays(lastActivity('tv:1'), NOW)).toBeNull();
    expect(prevDue('tv:1', 1, 3, NOW)).toBe(false);
    expect(watchedBefore('tv:1', 1, 3)).toBe(true);
  });

  it('plus proposé une fois lu ou passé pour cet épisode, de nouveau pour le suivant', () => {
    markPrevSeen('tv:1', 1, 3);
    expect(prevDue('tv:1', 1, 3, NOW)).toBe(false);
    expect(prevDue('tv:1', 1, 4, NOW)).toBe(true);
  });
});
