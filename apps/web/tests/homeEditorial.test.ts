// Accueil éditorialisé (LAST-1694) : collections de la semaine (accroche, filtres de l'accueil) et frise des sorties.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const tmdbMock = vi.fn();
const requestJsonMock = vi.fn();

vi.mock('../src/data/lt', async (orig) => ({ ...(await orig<typeof import('../src/data/lt')>()), tmdb: (...a: unknown[]) => tmdbMock(...a) }));
vi.mock('../src/data/transport', async (orig) => ({ ...(await orig<typeof import('../src/data/transport')>()), requestJson: (...a: unknown[]) => requestJsonMock(...a) }));
vi.mock('../src/data/config', async (orig) => ({ ...(await orig<typeof import('../src/data/config')>()), ltUrl: (p: string, q?: Record<string, string>) => 'http://x/lt/' + p + '?' + new URLSearchParams(q ?? {}) }));
vi.mock('../src/ui/avail', () => ({ filterAvailable: async (items: unknown[]) => items }));

import fs from 'node:fs';
import path from 'node:path';
const shell = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
const shellBody = shell.slice(shell.indexOf('<body>') + 6, shell.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
document.body.innerHTML = shellBody;

const { mondayOf, regionalRelease, hasReadableTitle, mountHomeEditorial } = await import('../src/ui/homeEditorial');
const { todayStr, addDays } = await import('../src/ui/dates');

const flush = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0)); };
const movies = (from: number, n: number) => ({ total_pages: 1, results: Array.from({ length: n }, (_, i) => ({ id: from + i, title: 'Film ' + (from + i), poster_path: '/p.jpg', backdrop_path: '/b.jpg', release_date: '2001-01-01', vote_count: 300 })) });

describe('frise : dates', () => {
  it('mondayOf donne le lundi de la semaine', () => {
    expect(mondayOf('2026-12-01')).toBe('2026-11-30'); // mardi
    expect(mondayOf('2026-11-30')).toBe('2026-11-30'); // lundi
    expect(mondayOf('2026-12-06')).toBe('2026-11-30'); // dimanche
  });

  it('regionalRelease garde la date de la région, du bon type, dans la semaine', () => {
    const detail = { release_dates: { results: [
      { iso_3166_1: 'US', release_dates: [{ type: 4, release_date: '2026-12-01T00:00:00.000Z' }] },
      { iso_3166_1: 'FR', release_dates: [{ type: 3, release_date: '2026-10-01T00:00:00.000Z' }, { type: 4, release_date: '2026-12-03T00:00:00.000Z' }] },
    ] } };
    expect(regionalRelease(detail, 'FR', [4], '2026-11-30', '2026-12-06')).toBe('2026-12-03');
    expect(regionalRelease(detail, 'FR', [2, 3], '2026-11-30', '2026-12-06')).toBeNull();
    expect(regionalRelease(detail, 'BE', [4], '2026-11-30', '2026-12-06')).toBeNull();
  });

  it('regionalRelease écarte les films déjà sortis avant dans la région (fausse sortie en salle le jour d\'une diffusion télé)', () => {
    const jeff = { release_dates: { results: [
      { iso_3166_1: 'FR', release_dates: [
        { type: 3, release_date: '2023-12-20T00:00:00.000Z' },
        { type: 4, release_date: '2024-08-09T00:00:00.000Z' },
        { type: 6, release_date: '2026-08-21T00:00:00.000Z' },
        { type: 3, release_date: '2026-12-10T00:00:00.000Z', note: 'W9' },
      ] },
    ] } };
    expect(regionalRelease(jeff, 'FR', [2, 3], '2026-12-07', '2026-12-13')).toBeNull();
    // Déjà en numérique, puis une « sortie en salle » : pas une nouveauté non plus.
    const vod = { release_dates: { results: [{ iso_3166_1: 'FR', release_dates: [
      { type: 4, release_date: '2026-11-01T00:00:00.000Z' }, { type: 3, release_date: '2026-12-09T00:00:00.000Z' },
    ] }] } };
    expect(regionalRelease(vod, 'FR', [2, 3], '2026-12-07', '2026-12-13')).toBeNull();
    // Avant-première (type 1) puis vraie sortie : gardée.
    const neuf = { release_dates: { results: [{ iso_3166_1: 'FR', release_dates: [
      { type: 1, release_date: '2026-11-20T00:00:00.000Z' }, { type: 3, release_date: '2026-12-09T00:00:00.000Z' },
    ] }] } };
    expect(regionalRelease(neuf, 'FR', [2, 3], '2026-12-07', '2026-12-13')).toBe('2026-12-09');
  });

  it('hasReadableTitle écarte les titres restés dans une langue étrangère', () => {
    expect(hasReadableTitle({ title: 'டிரெயின்', original_title: 'டிரெயின்', original_language: 'ta' }, 'fr')).toBe(false);
    expect(hasReadableTitle({ title: 'Le Voyage', original_title: '旅', original_language: 'ja' }, 'fr')).toBe(true);
    expect(hasReadableTitle({ title: 'Claude', original_title: 'Claude', original_language: 'en' }, 'fr')).toBe(true);
    expect(hasReadableTitle({ name: 'Dark', original_name: 'Dark', original_language: 'de' }, 'de-DE')).toBe(true);
  });
});

describe('accueil éditorialisé', () => {
  beforeEach(() => {
    document.getElementById('slots')?.remove();
    document.body.insertAdjacentHTML('beforeend', '<div id="slots"><div id="ed-slot"></div><div id="wk-slot"></div></div>');
    tmdbMock.mockReset();
    requestJsonMock.mockReset();
  });

  it('affiche les collections avec accroche, sans doublon, et écarte celles trop courtes', async () => {
    requestJsonMock.mockResolvedValue({ week: '2026-W49', collections: [
      { id: 'ed-a', title: 'Les pépites de 2026', pitch: 'Personne ne les a vues.', type: 'movie', params: { with_genres: '18' } },
      { id: 'ed-b', title: 'Trop courte', pitch: 'x', type: 'movie', params: { with_genres: '35' } },
      { id: 'ed-c', title: 'Un film, un pays', pitch: 'Cap sur la Corée.', type: 'movie', params: { with_origin_country: 'KR' } },
    ] });
    tmdbMock.mockImplementation(async (path: string, params: Record<string, string>) => {
      if (path === 'discover/movie' && params.with_genres === '18') return movies(1, 12);
      if (path === 'discover/movie' && params.with_genres === '35') return movies(100, 3);
      if (path === 'discover/movie' && params.with_origin_country === 'KR') return movies(5, 20); // 5..12 déjà dans la première
      return { results: [] };
    });
    mountHomeEditorial();
    await flush();
    const slot = document.getElementById('ed-slot')!;
    const titles = [...slot.querySelectorAll('h2')].map((h) => h.textContent);
    expect(titles).toEqual(['Les pépites de 2026', 'Un film, un pays']);
    expect(slot.querySelectorAll('.ed-kicker').length).toBe(1);
    expect(slot.querySelector('.ed-pitch')!.textContent).toBe('Personne ne les a vues.');
    // Région et disponibilité ajoutées à la recette ; la seconde collection ne répète pas les titres de la première.
    const call = tmdbMock.mock.calls.find((c) => c[1]?.with_genres === '18')!;
    expect(call[1].watch_region).toBeTruthy();
    expect(call[1]['primary_release_date.lte']).toBe(todayStr());
    const second = [...slot.querySelectorAll('section')[1]!.querySelectorAll('[data-tile]')].map((e) => (e as HTMLElement).dataset.tile);
    expect(second.length).toBeGreaterThanOrEqual(8);
    expect(second.every((k) => Number(k!.split(':')[1]) >= 13)).toBe(true);
  });

  it('frise : une rangée par jour de sortie, jours vides masqués, « +N » qui déplie, filtre par voie', async () => {
    requestJsonMock.mockResolvedValue({ collections: [] });
    const monday = mondayOf(todayStr());
    const wed = addDays(monday, 2);
    const salle = Array.from({ length: 6 }, (_, i) => ({ id: 80 + i, title: 'Salle ' + i, original_title: 'Salle ' + i, original_language: 'fr', poster_path: '/p.jpg', release_date: wed }));
    tmdbMock.mockImplementation(async (path: string, params: Record<string, string>) => {
      if (path === 'discover/movie' && params.with_release_type === '4') return { results: [{ id: 7, title: 'Numérique', poster_path: '/p.jpg', release_date: '2026-06-01' }] };
      if (path === 'discover/movie') return { results: [...salle, { id: 99, title: 'டிரெயின்', original_title: 'டிரெயின்', original_language: 'ta', poster_path: '/p.jpg', release_date: wed }] };
      if (path === 'discover/tv') return { results: [{ id: 9, name: 'Série', poster_path: '/p.jpg', first_air_date: monday }] };
      if (path === 'movie/7') return { release_dates: { results: [{ iso_3166_1: 'FR', release_dates: [{ type: 4, release_date: wed + 'T00:00:00.000Z' }] }] } };
      if (/^movie\/(8\d|99)$/.test(path)) return { release_dates: { results: [{ iso_3166_1: 'FR', release_dates: [{ type: 3, release_date: wed + 'T00:00:00.000Z' }] }] } };
      return { results: [] };
    });
    mountHomeEditorial();
    await flush();
    const slot = document.getElementById('wk-slot')!;
    const days = () => slot.querySelectorAll('.wk-day');
    expect(days().length).toBe(2); // lundi et mercredi seulement
    expect(days()[0]!.querySelectorAll('.wk-card').length).toBe(1);
    // Mercredi : 7 sorties lisibles (6 en salle + 1 en numérique), le titre en tamoul est écarté ; 4 affiches puis « +3 ».
    expect(slot.textContent).not.toContain('டிரெயின்');
    expect(days()[1]!.querySelectorAll('.wk-card').length).toBe(4);
    const more = days()[1]!.querySelector('.wk-more') as HTMLButtonElement;
    expect(more.textContent).toContain('+3');
    more.click();
    expect(days()[1]!.querySelectorAll('.wk-card').length).toBe(7);
    expect(document.activeElement).toBe(days()[1]!.querySelectorAll('.wk-card')[4]); // télécommande : le focus suit
    expect(days()[1]!.querySelector('.wk-more')).toBeNull();
    // Flèches : la rangée se parcourt carte par carte et ne déborde pas aux bouts.
    const all = [...slot.querySelectorAll<HTMLElement>('.wk-card')];
    all[0]!.focus();
    const key = (k: string) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    expect(key('ArrowLeft')).toBe(false); // bout gauche : touche prise, focus inchangé
    expect(document.activeElement).toBe(all[0]);
    key('ArrowRight');
    expect(document.activeElement).toBe(all[1]);
    all[all.length - 1]!.focus();
    key('ArrowRight');
    expect(document.activeElement).toBe(all[all.length - 1]);
    // Mode TV : la touche est laissée à la navigation commune (ui/tvNav.ts), qui centre l'affiche.
    document.documentElement.dataset.device = 'tv';
    all[0]!.focus();
    expect(key('ArrowRight')).toBe(true);
    delete document.documentElement.dataset.device;
    expect(slot.querySelectorAll('[data-wk]').length).toBe(4); // Tout + 3 voies
    (slot.querySelector('[data-wk="digital"]') as HTMLButtonElement).click();
    expect(slot.querySelectorAll('.wk-card').length).toBe(1);
    expect(days().length).toBe(1);
    expect((slot.querySelector('.wk-card') as HTMLElement).dataset.lane).toBe('digital');
  });
});
