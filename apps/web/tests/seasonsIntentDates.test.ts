// Saisons (numérotation canonique ou TMDB), minuterie d'intention de survol et compte à rebours des dates.
import { afterEach, describe, expect, it, vi } from 'vitest';

const canon = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('../src/data/series', () => ({
  fetchCanon: vi.fn(async () => canon.value),
  tmdbShape: (e: { number: number; title: string }) => ({ episode_number: e.number, name: e.title }),
}));
vi.mock('../src/data/lt', () => ({ tmdb: vi.fn(async (path: string) => ({ episodes: [{ episode_number: 1, name: path }], poster_path: '/p.jpg' })) }));

import { addDays, countdown, todayStr } from '../src/ui/dates';
import { intentTimer } from '../src/ui/intent';
import { nextSeasonNumber, seasonEpisodes } from '../src/ui/seasons';

afterEach(() => { canon.value = null; vi.useRealTimers(); });

describe('seasons', () => {
  it('lit la saison canonique quand elle existe', async () => {
    canon.value = { seasons: [{ number: 1, name: 'Un', episodes: [{ number: 1, title: 'Pilote' }] }, { number: 3, name: 'Trois', episodes: [{ number: 1, title: 'x' }] }] };
    expect(await seasonEpisodes(42, 1)).toEqual({ episodes: [{ episode_number: 1, name: 'Pilote' }], name: 'Un', canonical: true });
    expect(await seasonEpisodes(42, 2)).toEqual({ episodes: [], name: '', canonical: true });
    expect(await nextSeasonNumber(42, 1)).toBe(3);
    expect(await nextSeasonNumber(42, 3)).toBeNull();
  });

  it('se replie sur TMDB sans numérotation canonique', async () => {
    const d = await seasonEpisodes(42, 2);
    expect(d.canonical).toBe(false);
    expect(d.poster_path).toBe('/p.jpg');
    expect(await nextSeasonNumber(42, 2)).toBe(3);
  });
});

describe('intentTimer', () => {
  it('n’appelle qu’après un survol stable, et jamais après annulation', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const it1 = intentTimer(100);
    it1.arm(fn);
    expect(it1.pending()).toBe(true);
    it1.arm(fn);
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledOnce();
    expect(it1.pending()).toBe(false);
    it1.arm(fn);
    it1.cancel();
    vi.advanceTimersByTime(200);
    expect(fn).toHaveBeenCalledOnce();
  });
});

describe('countdown', () => {
  it('dit quand sort une date', () => {
    const today = todayStr();
    expect(countdown(addDays(today, -1))).toBe('');
    expect(countdown(today)).toBe('aujourd’hui');
    expect(countdown(addDays(today, 1))).toBe('demain');
    expect(countdown(addDays(today, 10))).toBe('dans 10 jours');
    expect(countdown(addDays(today, 90))).toBe('dans 3 mois');
  });
});
