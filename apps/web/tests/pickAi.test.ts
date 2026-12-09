// « Ce soir ? » avec l'IA : phrase envoyée à /lt/describe, titres aimés du profil, pile IA puis TMDB (récents d'abord).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
  ratings: [] as Array<{ type: string; title: string; rating: number }>,
  cont: [] as Array<{ type: string; title: string }>,
  lib: [] as Array<{ type: string; title: string; addedAt: number }>,
}));
const kid = vi.hoisted(() => ({ on: false }));
vi.mock('../src/data/userStore', () => ({
  userStore: { getRatings: () => store.ratings, continueWatching: () => store.cont, getLibrary: () => [...store.lib] },
}));
vi.mock('../src/data/auth', () => ({ isKidProfile: () => kid.on }));
vi.mock('../src/data/homeFilters', () => ({ keepVisible: <T extends { key: string }>(l: T[]) => l.filter((x) => x.key !== 'movie:666') }));
vi.mock('../src/data/lt', () => ({ postLt: vi.fn(), tmdb: vi.fn() }));

import type { PickTitle } from '../src/data/pick';
import { aiDeck, aiQuery, likedTitles, mergeDecks, recentFirst } from '../src/data/pickAi';

const now = new Date(2026, 11, 9, 23, 31);
const title = (id: number, year: string): PickTitle => ({ key: 'movie:' + id, type: 'movie', id, name: 'F' + id, posterPath: '/p', backdropPath: '', year, overview: '', genreIds: [], vote: 7 });

beforeEach(() => {
  kid.on = false;
  store.ratings = [{ type: 'movie', title: 'Past Lives', rating: 4.5 }, { type: 'movie', title: 'Navet', rating: 1 }, { type: 'tv', title: 'Severance', rating: 5 }];
  store.cont = [{ type: 'movie', title: 'Aftersun' }, { type: 'movie', title: 'Past Lives' }];
  store.lib = [{ type: 'movie', title: 'Old', addedAt: 1 }, { type: 'movie', title: 'Coco', addedAt: 9 }];
});

describe('phrase envoyée au modèle', () => {
  it('titres aimés : bien notés, puis entamés, puis la liste (plus récents d’abord), du bon type, sans doublon', () => {
    expect(likedTitles('movie')).toEqual(['Past Lives', 'Aftersun', 'Coco']);
    expect(likedTitles('tv')).toEqual(['Severance']);
  });

  it('humeur, récents, durée et titres aimés ; jamais plus de 200 caractères', () => {
    const q = aiQuery({ media: 'movie', mood: 'pleurer', length: 'court' }, ['Past Lives', 'Aftersun'], now);
    expect(q).toBe('Films récents (sortis depuis 2018) bouleversants, qui font pleurer, très bien notés de moins d’1 h 30, dans l’esprit de Past Lives, Aftersun');
    expect(aiQuery({ media: 'tv' }, [], now)).toBe('Séries récentes (sorties depuis 2018) très bien notés, variés');
    const long = aiQuery({ media: 'movie', mood: 'leger' }, ['x'.repeat(90), 'y'.repeat(90), 'z'.repeat(90)], now);
    expect(long.length).toBeLessThanOrEqual(200);
    expect(long).toContain('x'.repeat(90));
    expect(aiQuery({ media: 'movie' }, ['w'.repeat(300)], now).length).toBeLessThanOrEqual(200);
  });
});

describe('pile de l’IA', () => {
  it('titres du bon type avec affiche, masqués retirés, marqués « ai »', async () => {
    const ask = vi.fn(async () => ({ items: [
      { id: 1, title: 'Bon', media_type: 'movie', poster_path: '/a' },
      { id: 2, name: 'Série', media_type: 'tv', poster_path: '/b' },
      { id: 3, title: 'Sans affiche', media_type: 'movie' },
      { id: 666, title: 'Masqué', media_type: 'movie', poster_path: '/c' },
      { id: 1, title: 'Bon', media_type: 'movie', poster_path: '/a' },
    ] }));
    const out = await aiDeck({ media: 'movie', mood: 'pleurer' }, now, ask as never);
    expect(out.map((x) => [x.key, x.ai])).toEqual([['movie:1', true]]);
    expect(ask).toHaveBeenCalledWith('describe', { query: expect.stringContaining('dans l’esprit de Past Lives'), language: expect.any(String) }, { timeoutMs: 25_000 });
  });

  it('profil enfant : aucun appel ; panne ou délai : liste vide', async () => {
    const ask = vi.fn(async () => { throw new Error('429'); });
    kid.on = true;
    expect(await aiDeck({ media: 'movie' }, now, ask as never)).toEqual([]);
    expect(ask).not.toHaveBeenCalled();
    kid.on = false;
    expect(await aiDeck({ media: 'movie' }, now, ask as never)).toEqual([]);
    vi.useFakeTimers();
    const slow = aiDeck({ media: 'movie' }, now, (() => new Promise(() => undefined)) as never);
    await vi.advanceTimersByTimeAsync(9000);
    expect(await slow).toEqual([]);
    vi.useRealTimers();
  });

  it('IA d’abord, puis TMDB avec les titres récents en tête, sans doublon', () => {
    const ai = [title(1, '2024')];
    const base = [title(2, '1999'), title(1, '2024'), title(3, '2021'), title(4, '')];
    expect(recentFirst(base, now).map((x) => x.id)).toEqual([1, 3, 2, 4]);
    expect(mergeDecks(ai, base, now).map((x) => x.id)).toEqual([1, 3, 2, 4]);
  });
});
