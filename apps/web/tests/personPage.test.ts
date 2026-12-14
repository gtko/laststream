// Fiche d'une personnalité (#/person/<id>) ouverte par le routeur : en-tête (rôles, âge, liens), rangées, photos, « En deux
// mots », filmographie complète (filtres et tris), biographie anglaise en secours, erreur de chargement, préchargement au toucher.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => [] as string[]);
const PERSON = {
  id: 7, name: 'Ada Martin', gender: 1, known_for_department: 'Acting', birthday: '1980-05-02', place_of_birth: 'Lyon',
  profile_path: '/p.jpg', biography: '',
  external_ids: { imdb_id: 'nm1', instagram_id: 'ada', twitter_id: 'ada_x' },
  images: { profiles: [{ file_path: '/ph1.jpg' }, { file_path: '/ph2.jpg' }] },
  combined_credits: {
    cast: [
      { id: 1, media_type: 'movie', title: 'Premier film', release_date: '2005-03-01', character: 'Lise', popularity: 10, vote_count: 900, vote_average: 7.5, backdrop_path: '/b1.jpg', poster_path: '/m1.jpg', genre_ids: [18] },
      { id: 2, media_type: 'tv', name: 'Série culte', first_air_date: '2012-09-01', character: 'Mona', episode_count: 24, popularity: 30, vote_count: 500, vote_average: 8.1, poster_path: '/t2.jpg', genre_ids: [18] },
      { id: 3, media_type: 'tv', name: 'Talk-show', first_air_date: '2015-01-01', character: 'Herself', genre_ids: [10767] },
      { id: 4, media_type: 'movie', title: 'Bientôt', release_date: '2999-01-01', character: 'Eve', genre_ids: [18] },
      { id: 9, media_type: 'person' },
    ],
    crew: [
      { id: 5, media_type: 'movie', title: 'Son film', release_date: '2020-06-01', job: 'Director', department: 'Directing', popularity: 5, vote_count: 50, vote_average: 6.9, genre_ids: [18] },
      { id: 5, media_type: 'movie', title: 'Son film', release_date: '2020-06-01', job: 'Screenplay', department: 'Writing', genre_ids: [18] },
      { id: 6, media_type: 'movie', title: 'Produit', release_date: '2018-01-01', job: 'Executive Producer', department: 'Production', genre_ids: [18] },
      { id: 8, media_type: 'movie', title: 'Technique', release_date: '2010-01-01', job: 'Gaffer', department: 'Lighting', genre_ids: [18] },
    ],
  },
};
// Filmographie fournie : rangées « Les plus récents » et « Les mieux notés » en plus.
const MANY = Array.from({ length: 10 }, (_, i) => ({
  id: 100 + i, media_type: i % 3 ? 'movie' : 'tv', ...(i % 3 ? { title: 'Film ' + i, release_date: (2000 + i) + '-01-01' } : { name: 'Série ' + i, first_air_date: (2000 + i) + '-01-01' }),
  character: 'Rôle', popularity: 100 - i * 7, vote_count: 500, vote_average: 5 + (i % 4), poster_path: '/x.jpg', genre_ids: [18],
}));
vi.mock('../src/data/lt', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/lt')>();
  return {
    ...actual,
    tmdb: vi.fn(async (p: string, params: Record<string, string> = {}) => {
      calls.push(p + (params.language ? '@' + params.language : ''));
      if (p === 'person/404') throw new Error('introuvable');
      if (p === 'person/7' && params.language === 'en-US') return { biography: 'An actress. '.repeat(40) };
      if (p === 'person/7') return structuredClone(PERSON);
      if (p === 'person/8') return { ...structuredClone(PERSON), id: 8, combined_credits: { cast: MANY, crew: [] } };
      return { results: [] };
    }),
    personWhy: vi.fn(async () => ({ text: 'Actrice lyonnaise, révélée par une série.' })),
  };
});

let router: typeof import('../src/ui/router');
const detail = () => document.getElementById('detail') as HTMLElement;
const settle = async () => { for (let i = 0; i < 25; i++) await new Promise<void>((r) => setTimeout(r, 0)); };
const listNames = () => Array.from(detail().querySelectorAll('#pp-list .pp-t strong')).map((n) => n.textContent);

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
  window.scrollTo = () => undefined;
  router = await import('../src/ui/router');
  // Page chargée à la demande par le routeur (plus au démarrage) : déjà en mémoire, elle s'ouvre dans le même tour.
  await import('../src/ui/person');
});

async function open(hash: string) {
  location.hash = '#/';
  router.route();
  location.hash = hash;
  router.route();
  await settle();
}

describe('fiche personnalité', () => {
  it('en-tête, rangées, photos, « En deux mots » et biographie anglaise en secours', async () => {
    await open('#/person/7');
    expect(calls).toContain('person/7@en-US');
    expect(detail().querySelector('#pp-title')!.textContent).toBe('Ada Martin');
    expect(detail().querySelector('.pp-roles')!.textContent).toContain('Actrice');
    expect(detail().querySelector('.pp-roles')!.textContent).toContain('Réalisatrice');
    expect(detail().querySelector('.pp-life')!.textContent).toContain('Lyon');
    expect(detail().querySelectorAll('.pp-link')).toHaveLength(3);
    expect(detail().querySelectorAll('.pp-photo')).toHaveLength(2);
    expect(detail().querySelector('#pp-bio')!.classList.contains('is-clamped')).toBe(true);
    expect(detail().querySelector('#pp-known')).not.toBeNull();
    expect(detail().querySelector('#pp-dir')).not.toBeNull();
    expect((detail().querySelector('#pp-why') as HTMLElement).hidden).toBe(false);
    expect(detail().querySelector('#pp-why-text')!.textContent).toContain('lyonnaise');
    expect(detail().querySelector('#pp-series')!.textContent).not.toContain('Talk-show');
  });

  it('rangées : populaires, plus récents, films, séries par popularité, mieux notés', async () => {
    await open('#/person/7');
    expect(detail().querySelector('#pp-recent')).toBeNull(); // trop peu de crédits
    expect(detail().querySelector('#pp-top')).toBeNull();
    await open('#/person/8');
    const names = (id: string) => Array.from(detail().querySelectorAll('#' + id + ' [data-tile] .t-name, #' + id + ' .card-title, #' + id + ' [aria-label]'))
      .map((n) => n.getAttribute('aria-label') || n.textContent || '');
    const ids = Array.from(detail().querySelectorAll('.pp-rows > .row-section')).map((n) => n.id);
    expect(ids.slice(0, 5)).toEqual(['pp-known', 'pp-recent', 'pp-films', 'pp-series', 'pp-top']);
    expect(names('pp-recent')[0]).toContain('9');
    expect(names('pp-films')[0]).toContain('Film 1');
    expect(names('pp-series')[0]).toContain('Série 0');
  });

  it('filmographie complète : filtres et tris', async () => {
    await open('#/person/7');
    const { state } = await import('../src/ui/state');
    const { renderFilmography } = await import('../src/ui/person');
    expect(listNames()[0]).toBe('Bientôt');
    for (const [filter, sort, first] of [['tv', 'recent', 'Talk-show'], ['movie', 'pop', 'Premier film'], ['all', 'rating', 'Série culte']] as const) {
      state.pp!.filter = filter;
      state.pp!.sort = sort;
      renderFilmography();
      await settle();
      expect(listNames()[0]).toBe(first);
    }
    state.pp!.filter = 'Production';
    renderFilmography();
    await settle();
    expect(listNames()).toEqual(['Produit']);
    state.pp!.filter = 'Inconnu';
    renderFilmography();
    expect(detail().querySelector('#pp-list .row-msg')).not.toBeNull();
  });

  it('erreur de chargement : message de la page', async () => {
    await open('#/person/404');
    expect(detail().textContent).toContain('Cette fiche personne n’a pas pu être chargée.');
  });

  it('un appui sur un lien de personnalité précharge la page', async () => {
    await import('../src/ui/prefetch');
    const a = document.createElement('a');
    a.href = '#/person/12';
    document.body.appendChild(a);
    a.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await settle();
    a.remove();
    expect(detail().querySelector('#pp-title')).toBeNull();
  });
});
