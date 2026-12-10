// Récolte des signaux de l'algorithme de recommandation : affiches vues, fiches ouvertes, listes, lectures, profil.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const sent: any[] = [];
vi.mock('../src/data/userApi', async (orig) => ({
  ...(await orig<typeof import('../src/data/userApi')>()),
  call: (_path: string, o: { body?: any } = {}) => {
    sent.push(...(o.body?.events || []));
    return Promise.resolve({ accepted: 1 });
  },
}));

/** IntersectionObserver factice : les tests décident ce qui est visible. */
let ioCallback: ((entries: Partial<IntersectionObserverEntry>[]) => void) | null = null;
const observed: Element[] = [];
class FakeIO {
  constructor(cb: (entries: Partial<IntersectionObserverEntry>[]) => void) { ioCallback = cb; }
  observe(el: Element) { observed.push(el); }
  disconnect() {}
}
(globalThis as any).IntersectionObserver = FakeIO;
(globalThis as any).requestAnimationFrame = (fn: () => void) => setTimeout(fn, 0);

const { auth } = await import('../src/data/auth');
const { flushReco } = await import('../src/data/recoApi');
const { emitDataEvent } = await import('../src/data/events');
const { userStore } = await import('../src/data/userStore');
const { state } = await import('../src/ui/state.js');
const collect = await import('../src/ui/recoCollect');

const flushed = async () => { await flushReco(); const out = sent.splice(0); return out; };
const entry = { type: 'movie' as const, id: 7, title: 'Sept', poster: '' };

beforeAll(() => {
  auth.status = 'ready';
  auth.profile = { id: 'p1' } as never;
  state.byKey.set('movie:7', { key: 'movie:7', genreIds: [18], originalLanguage: 'fr', year: '1995', originCountry: ['FR'] });
  collect.startRecoCollect();
  collect.startRecoCollect(); // une seule fois
});
afterAll(() => { auth.status = 'local'; auth.profile = null; });
beforeEach(async () => { await flushed(); location.hash = ''; });

describe('contexte', () => {
  it('endroit de l’app tiré de l’adresse', () => {
    expect(['', '#/', '#/search', '#/movie/1', '#/tv/2', '#/browse/ai', '#/films', '#/??'].map(collect.surfaceOf))
      .toEqual(['home', 'home', 'search', 'fiche', 'fiche', 'home-ai', 'films', 'other']);
  });

  it('appareil et traits d’un titre', () => {
    expect(collect.deviceOf()).toBe('desktop');
    localStorage.setItem('laststream.ui.tv', '1');
    expect(collect.deviceOf()).toBe('tv');
    localStorage.removeItem('laststream.ui.tv');
    expect(collect.featuresOf('movie:7')).toEqual({ g: [18], l: 'fr', y: 1995, c: ['FR'] });
    expect(collect.featuresOf('movie:404')).toBeUndefined();
  });
});

describe('signaux', () => {
  it('clic sur une affiche : fiche ouverte, ou signal de recherche depuis la recherche', async () => {
    document.body.innerHTML = '<div data-open="movie:7"><span id="in">x</span></div><p id="out">y</p>';
    (document.getElementById('in') as HTMLElement).click();
    (document.getElementById('out') as HTMLElement).click();
    location.hash = '#/search';
    (document.getElementById('in') as HTMLElement).click();
    const events = await flushed();
    expect(events.map((e) => e.k)).toEqual(['open', 'search']);
    expect(events[0]).toMatchObject({ i: 'movie:7', s: 'home', f: { g: [18], l: 'fr', y: 1995, c: ['FR'] } });
  });

  it('affiche vue une seconde : une impression, une seule fois par page', async () => {
    vi.useFakeTimers();
    try {
      document.body.innerHTML = '<div data-tile="movie:7"></div><div data-tile="movie:8"></div>';
      collect.watchTiles(document);
      collect.watchTiles(document); // déjà suivies
      const [a, b] = observed.slice(-2) as HTMLElement[];
      expect(observed.filter((el) => el === a)).toHaveLength(1);
      ioCallback!([{ target: a, isIntersecting: true }, { target: b, isIntersecting: true }]);
      ioCallback!([{ target: b, isIntersecting: false }]);
      await vi.advanceTimersByTimeAsync(collect.IMPRESSION_MS + 10);
      ioCallback!([{ target: a, isIntersecting: true }]);
      await vi.advanceTimersByTimeAsync(collect.IMPRESSION_MS + 10);
    } finally {
      vi.useRealTimers();
    }
    const events = await flushed();
    expect(events.map((e) => [e.k, e.i])).toEqual([['impression', 'movie:7']]);
  });

  it('ajouts à Ma liste et à « À regarder plus tard », vu à la main', async () => {
    userStore.addToLibrary(entry);
    userStore.toggleLater(entry);
    await userStore.setWatched('movie:7', null, true);
    emitDataEvent({ kind: 'watched', key: 'movie:7' }); // déjà compté
    userStore.removeFromLibrary('movie:7');
    const events = await flushed();
    expect(events.map((e) => e.k)).toEqual(['list', 'later', 'finish']);
  });

  it('lecture : lancée, revue, arrêtée avec la part regardée, finie ; profil changé', async () => {
    emitDataEvent({ kind: 'profile' });
    userStore.setProgress({ ...entry, key: 'movie:7', position: 600, duration: 6000 });
    userStore.setProgress({ ...entry, key: 'movie:7', position: 1200, duration: 6000 });
    emitDataEvent({ kind: 'player' });
    userStore.setProgress({ key: 'movie:9', type: 'movie', id: 9, title: 'Neuf', poster: '', position: 5500, duration: 6000 });
    emitDataEvent({ kind: 'player' });
    const events = await flushed();
    expect(events.map((e) => e.k)).toEqual(['rewatch', 'stop', 'play', 'finish']);
    expect(events[1].v).toBeCloseTo(0.2);
  });
});
