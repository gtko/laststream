// Télécommande, « Parcourir » côté écran : rangées lues sur l'accueil affiché, recherche, fiche courte, ouverture.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tmdb = vi.fn();
vi.mock('../src/data/lt', () => ({ tmdb: (...a: unknown[]) => tmdb(...a) }));
vi.mock('../src/data/auth', () => ({ isKidProfile: () => kid }));
vi.mock('../src/data/homeFilters', () => ({ keepVisible: <T>(l: T[]) => (l || []).filter((x) => (x as { key: string }).key !== 'movie:666') }));
const getDetail = vi.fn();
vi.mock('../src/ui/catalog.js', () => ({
  getDetail: (...a: unknown[]) => getDetail(...a),
  register: (it: { key: string }) => { if (!byKey.has(it.key)) byKey.set(it.key, it); return byKey.get(it.key); },
  toItem: (raw: { id: number; title?: string; name?: string; poster_path?: string; backdrop_path?: string; media_type?: string; release_date?: string }, forced?: string) => {
    const type = (raw.media_type || forced) === 'tv' ? 'tv' : 'movie';
    return { key: type + ':' + raw.id, id: raw.id, type, name: raw.title || raw.name, posterPath: raw.poster_path || '', backdropPath: raw.backdrop_path || '', year: String(raw.release_date || '').slice(0, 4) };
  },
}));
const detail = document.createElement('div');
vi.mock('../src/ui/dom.js', () => ({ detailEl: detail }));
const byKey = new Map<string, unknown>();
const st = { byKey, data: null as unknown, ficheKey: '' };
vi.mock('../src/ui/state.js', () => ({ state: st }));
let kid = false;

const { findTitles, homeRows, openTitle, posterPathOf, titleDetail } = await import('../src/ui/remoteBrowse');

beforeEach(() => { byKey.clear(); st.data = null; st.ficheKey = ''; kid = false; tmdb.mockReset(); getDetail.mockReset(); });
afterEach(() => { document.body.replaceChildren(); detail.replaceChildren(); history.replaceState(null, '', '/'); });

describe('Parcourir côté écran', () => {
  it('chemin d’affiche : brut ou depuis l’adresse TMDB, sinon rien', () => {
    expect(posterPathOf({ posterPath: '/a.jpg' })).toBe('/a.jpg');
    expect(posterPathOf({ poster: 'https://image.tmdb.org/t/p/w342/b.png' })).toBe('/b.png');
    expect(posterPathOf(undefined, 'https://evil.test/c.jpg')).toBe('');
    expect(posterPathOf({ posterPath: '/../x.jpg' })).toBe('');
  });

  it('rangées de l’accueil affiché : titres, tuiles sans doublon, noms du catalogue', () => {
    byKey.set('movie:1', { key: 'movie:1', type: 'movie', id: 1, name: 'Dune', posterPath: '/d.jpg', year: '2021' });
    // eslint-disable-next-line laststream/no-html-sink -- gabarit de test
    document.body.innerHTML =
      '<section class="row-section"><h2 class="row-title">Top 10</h2>' +
      '<div data-tile="movie:1"></div><div data-tile="movie:1"></div><div data-tile="tv:2"><img src="https://image.tmdb.org/t/p/w342/t.jpg"><span class="card-title">Arcane</span></div><div data-tile="person:3"></div></section>' +
      '<section class="row-section"><h2 class="row-title">Vide</h2></section>';
    expect(homeRows()).toEqual([{ t: 'Top 10', items: [{ k: 'movie:1', n: 'Dune', p: '/d.jpg', y: '2021' }, { k: 'tv:2', n: 'Arcane', p: '/t.jpg', y: '' }] }]);
  });

  it('accueil pas encore affiché : rangées chargées, titres masqués retirés', () => {
    st.data = { rows: { top: [{ key: 'movie:5', type: 'movie', id: 5, name: 'Alien', posterPath: '/al.jpg', year: '1979' }, { key: 'movie:666', type: 'movie', id: 666, name: 'Masqué' }], start: [] } };
    expect(homeRows()).toEqual([{ t: 'Top 10', items: [{ k: 'movie:5', n: 'Alien', p: '/al.jpg', y: '1979' }] }]);
  });

  it('recherche : films et séries avec affiche, filtre enfant', async () => {
    expect(await findTitles(' a ')).toEqual([]);
    tmdb.mockResolvedValue({ results: [
      { id: 1, media_type: 'movie', title: 'Dune', poster_path: '/d.jpg', release_date: '2021-09-15', genre_ids: [878] },
      { id: 2, media_type: 'person', name: 'X', poster_path: '/p.jpg' },
      { id: 3, media_type: 'tv', name: 'Sans affiche', poster_path: null },
      { id: 4, media_type: 'movie', title: 'Dessin animé', poster_path: '/k.jpg', genre_ids: [16] },
    ] });
    expect((await findTitles('dune')).map((x) => x.k)).toEqual(['movie:1', 'movie:4']);
    expect(tmdb).toHaveBeenCalledWith('search/multi', { query: 'dune', include_adult: 'false' });
    kid = true;
    expect((await findTitles('dune')).map((x) => x.k)).toEqual(['movie:4']);
  });

  it('fiche courte : titre inconnu demandé à TMDB, bandes-annonces filtrées', async () => {
    tmdb.mockResolvedValue({ id: 9, name: 'Arcane', poster_path: '/a.jpg', backdrop_path: '/b.jpg' });
    getDetail.mockResolvedValue({ name: 'Arcane', overview: 'Résumé', genres: ['Animation', 'Action', 'Drame', 'X'], runtime: '', seasons: 2, trailers: [{ key: 'abcdefghijk' }, { key: 'x' }] });
    expect(await titleDetail('tv:9')).toEqual({ k: 'tv:9', n: 'Arcane', y: '', p: '/a.jpg', b: '/b.jpg', o: 'Résumé', g: ['Animation', 'Action', 'Drame'], rt: '', s: 2, tr: ['abcdefghijk'] });
    expect(tmdb).toHaveBeenCalledWith('tv/9');
    getDetail.mockResolvedValue(null);
    expect((await titleDetail('tv:9'))?.o).toBe('');
  });

  it('ouvrir : fiche affichée sur l’écran, lecture lancée quand le bouton apparaît', async () => {
    expect(await openTitle('movie:603', false)).toBe(true);
    expect(location.hash).toBe('#/movie/603');
    let ticks = 0;
    const play = vi.fn();
    const wait = async () => {
      ticks++;
      if (ticks === 2) {
        const b = document.createElement('button');
        b.dataset.play = '';
        b.addEventListener('click', play);
        detail.append(b);
        st.ficheKey = 'movie:603';
      }
    };
    expect(await openTitle('movie:603', true, wait)).toBe(true);
    expect(play).toHaveBeenCalledOnce();
    detail.replaceChildren();
    st.ficheKey = '';
    expect(await openTitle('movie:603', true, async () => undefined)).toBe(false);
  });
});
