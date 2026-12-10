import { afterEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
  progress: [] as { key: string; position: number; duration: number; finished?: boolean }[],
  watched: new Set<string>(),
}));
const detail = vi.hoisted(() => ({ el: null as HTMLElement | null }));
vi.mock('../src/data/userStore', () => ({
  userStore: {
    continueWatching: () => store.progress,
    isWatched: (key: string, s: number, e: number) => store.watched.has(key + ':' + s + ':' + e),
    getProgress: (key: string, s: number, e: number) => (e === 2 ? { position: 600, duration: 2400 } : null),
  },
}));
vi.mock('../src/ui/dom.js', () => ({ get detailEl() { return detail.el; } }));

import { movieEndsText, refreshFicheEnds, setFicheSeason } from '../src/ui/ficheEnds';
import { state } from '../src/ui/state.js';

const S = state as unknown as { model: unknown };

afterEach(() => { vi.useRealTimers(); store.progress = []; store.watched.clear(); S.model = null; });

describe('heure de fin sur la fiche', () => {
  it('film : lancé maintenant ou repris ; rien pour une série ou sans durée', () => {
    const m = { key: 'movie:1', type: 'movie', minutes: 120 };
    expect(movieEndsText(m)).toMatch(/si tu lances maintenant/);
    store.progress = [{ key: 'movie:1', position: 3600, duration: 7200 }];
    expect(movieEndsText(m)).toMatch(/si tu reprends maintenant/);
    expect(movieEndsText({ key: 'tv:1', type: 'tv', minutes: 40 })).toBe('');
    expect(movieEndsText({ key: 'movie:2' })).toBe('');
  });

  it('série : lignes écrites dans la fiche, minuterie arrêtée quand la fiche disparaît', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T20:00:00'));
    detail.el = document.createElement('div');
    detail.el.innerHTML = '<p data-ends-movie></p><p id="f-endsat"></p>';
    const m = { key: 'tv:9', type: 'tv', minutes: 40 };
    S.model = m;
    store.watched.add('tv:9:1:1');
    setFicheSeason(m, 1, [
      { episode_number: 1, air_date: '2026-01-01', runtime: 40 },
      { episode_number: 2, air_date: '2026-01-08', runtime: 40 },
      { episode_number: 3, air_date: '2026-01-15' },
      { episode_number: 4, air_date: '2099-01-01', runtime: 40 },
    ]);
    const sr = detail.el.querySelector('#f-endsat') as HTMLElement;
    expect(sr.hidden).toBe(false);
    expect(sr.textContent).toMatch(/Saison finie vers|avant minuit/);
    expect((detail.el.querySelector('[data-ends-movie]') as HTMLElement).hidden).toBe(true);
    detail.el.innerHTML = '';
    refreshFicheEnds();
    vi.advanceTimersByTime(30_000);
    expect(sr.isConnected).toBe(false);
  });

  it('dernier épisode et saison très longue', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T10:00:00'));
    detail.el = document.createElement('div');
    detail.el.innerHTML = '<p id="f-endsat"></p>';
    const m = { key: 'tv:5', type: 'tv', minutes: 60 };
    S.model = m;
    setFicheSeason(m, 1, [{ episode_number: 1, runtime: 60 }]);
    expect(detail.el.textContent).toMatch(/Dernier épisode/);
    setFicheSeason(m, 1, Array.from({ length: 20 }, (_, i) => ({ episode_number: i + 3, runtime: 60 })));
    expect(detail.el.textContent).toMatch(/pour finir la saison/);
    S.model = null;
    refreshFicheEnds();
  });
});
