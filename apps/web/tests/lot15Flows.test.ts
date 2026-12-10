// Fiche (collection, saison en échec, épisode visé) et aperçus de l'accueil (observateur de visibilité).
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { EPS, tmdb } = vi.hoisted(() => ({
  EPS: [1, 2, 3].map((e) => ({ episode_number: e, name: 'Épisode ' + e, air_date: '2020-01-01', still_path: null, runtime: 40, overview: '' })),
  tmdb: vi.fn(),
}));

vi.mock('hls.js', () => ({ default: class { static isSupported = () => false; } }));
vi.mock('../src/ui/seasons', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/ui/seasons')>()),
  seasonEpisodes: async (_id: unknown, n: number) => {
    if (n === 9) throw new Error('saison indisponible');
    return { poster_path: null, episodes: EPS };
  },
}));
vi.mock('../src/data/lt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/data/lt')>()),
  api: () => Promise.reject(new Error('hors test')),
  tmdb: (route: string) => tmdb(route),
}));

let sections: typeof import('../src/ui/ficheSections');
let preview: typeof import('../src/ui/preview');
let state: typeof import('../src/ui/state.js').state;
let nextId = 500;
const show = () => ({ key: 'tv:' + nextId, id: nextId++, type: 'tv', name: 'Série test', backdropPath: '', posterPath: '', seasons: [], lastAired: null });
const detail = () => document.getElementById('detail')!;

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  Element.prototype.scrollIntoView = () => {};
  sections = await import('../src/ui/ficheSections');
  preview = await import('../src/ui/preview');
  ({ state } = await import('../src/ui/state.js'));
});

beforeEach(() => {
  tmdb.mockReset();
  localStorage.clear();
});

describe('fiche : collection', () => {
  const coll = () => {
    detail().innerHTML = '<section id="f-p-coll"><h2 id="f-p-coll-h">Saga</h2><div id="f-coll"></div></section>';
  };
  const film = (id: number, date: string) => ({ id, title: 'Film ' + id, poster_path: '/p' + id + '.jpg', release_date: date });

  it('affiche les films sortis, du plus ancien au plus récent, sous le nom de la collection', async () => {
    coll();
    tmdb.mockResolvedValue({ name: 'La trilogie', parts: [film(3, '2010-05-01'), film(1, '2001-05-01'), film(2, '2099-01-01'), { id: 4, title: 'Sans affiche' }] });
    await sections.fillCollection({ key: 'movie:1', id: 1, collection: { id: 77 } }, state.token);
    expect(tmdb).toHaveBeenCalledWith('collection/77');
    const keys = [...document.querySelectorAll<HTMLElement>('#f-coll [data-tile]')].map((el) => el.dataset.tile);
    expect(keys).toEqual(['movie:1', 'movie:3']);
    expect(document.getElementById('f-p-coll-h')!.textContent).toBe('La trilogie');
  });

  it('retire le bloc quand la collection n’a qu’un film sorti, ou ne répond pas', async () => {
    coll();
    tmdb.mockResolvedValue({ parts: [film(1, '2001-05-01')] });
    await sections.fillCollection({ key: 'movie:1', id: 1, collection: { id: 77 } }, state.token);
    expect(document.getElementById('f-p-coll')).toBeNull();
    coll();
    tmdb.mockRejectedValue(new Error('TMDB indisponible'));
    await sections.fillCollection({ key: 'movie:1', id: 1, collection: { id: 77 } }, state.token);
    expect(document.getElementById('f-p-coll')).toBeNull();
  });
});

describe('fiche : saisons', () => {
  beforeEach(() => { detail().innerHTML = '<ul id="f-eplist"></ul>'; });

  it('saison qui ne charge pas : message et bouton Réessayer', async () => {
    await sections.loadSeason(show(), 9, state.token);
    const list = document.getElementById('f-eplist')!;
    expect(list.querySelector('[data-season-retry="9"]')).not.toBeNull();
    expect(list.hasAttribute('aria-busy')).toBe(false);
  });

  it('épisode visé par l’adresse : carte marquée', async () => {
    await sections.loadSeason(show(), 1, state.token, 2);
    const card = document.querySelector<HTMLElement>('#f-eplist .ep[data-ep="1:2"]')!;
    expect(card.classList.contains('is-target')).toBe(true);
    expect(state.seasonEps?.n).toBe(1);
  });
});

describe('aperçus de l’accueil', () => {
  it('suit la visibilité des blocs média et les observe tous', () => {
    const observed: Element[] = [];
    vi.stubGlobal('IntersectionObserver', class {
      observe(el: Element) { observed.push(el); }
      disconnect() {}
    });
    const app = document.getElementById('app')!;
    app.insertAdjacentHTML('beforeend', '<div data-media="movie:1" id="m1"></div><div data-media="movie:2" id="m2"></div>');
    preview.setupPreviews();
    expect(observed.map((el) => el.id)).toEqual(expect.arrayContaining(['m1', 'm2']));
    const el = document.getElementById('m1') as import('../src/ui/preview').MediaEl;
    preview.onDwell([{ target: el, intersectionRatio: 0 } as unknown as IntersectionObserverEntry]);
    expect(el._visible).toBe(false);
    preview.onDwell([{ target: el, intersectionRatio: 1 } as unknown as IntersectionObserverEntry]);
    expect(el._visible).toBe(true);
    expect(state.dwell.el).toBe(el);
    preview.cancelDwell();
    expect(state.dwell.el).toBeNull();
    vi.unstubAllGlobals();
  });
});
