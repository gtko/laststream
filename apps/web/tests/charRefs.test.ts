// Images de référence des personnages (LAST-1719) : noms, choix du wiki, de la page et des fichiers, AniList, cache.
import { describe, expect, it, vi } from 'vitest';
import { anilistImage, characterNames, charRefs, pickFiles, pickPage, sameName, wikiCandidates } from '../src/faces/charRefs';

const info = (extra = {}) => ({ key: 'movie:1', english: 'The Fantastic Four: First Steps', original: '', companies: ['Marvel Studios'], animated: false, anime: false, ...extra });

describe('charRefs', () => {
  it('noms du personnage sans mention de doublage, alias séparés', () => {
    expect(characterNames('Aang (voice)')).toEqual(['Aang']);
    expect(characterNames('Ben Grimm / The Thing')).toEqual(['Ben Grimm', 'The Thing']);
    expect(characterNames('Himself')).toEqual([]);
  });

  it('même nom malgré l’ordre ou les accents', () => {
    expect(sameName('Tanjiro Kamado', 'Kamado Tanjirou')).toBe(false);
    expect(sameName('Tanjiro Kamado', 'Kamado Tanjiro')).toBe(true);
    expect(sameName('Chihiro', 'Chihiro Ogino')).toBe(true);
  });

  it('wiki : grand studio d’abord, sinon le titre (avatar.fandom.com avant nickelodeon)', () => {
    expect(wikiCandidates(info())[0]).toBe('marvel');
    expect(wikiCandidates(info({ english: 'Avatar: The Last Airbender', companies: ['Nickelodeon Animation Studio'] })).slice(0, 2)).toEqual(['avatar', 'avatarlast']);
  });

  it('page du personnage : ni le film, ni un numéro de comics', () => {
    const hits = ['The Fantastic Four: First Steps', 'Fantastic Four: First Steps Vol 1 1', 'Benjamin Grimm (Earth-828)'];
    expect(pickPage(hits, 'Ben Grimm', 'The Fantastic Four: First Steps')).toBe('Benjamin Grimm (Earth-828)');
    expect(pickPage(['Miles Morales (Earth-1610B)/Gallery'], 'Miles Morales', 'Spider-Man: Into the Spider-Verse')).toBe('Miles Morales (Earth-1610B)');
  });

  it('fichiers : image principale, puis ceux de ce titre, sans logos', () => {
    const files = ['Fantastic Four logo.png', 'Benjamin Grimm (Earth-828) from Marvel Legends 001.jpg', 'Benjamin Grimm (Earth-828) from The Fantastic Four First Steps 001.jpg', 'Random.jpg'];
    expect(pickFiles(files, 'Main.jpg', 'Ben Grimm', 'Benjamin Grimm (Earth-828)', 'The Fantastic Four: First Steps'))
      .toEqual(['Main.jpg', 'Benjamin Grimm (Earth-828) from The Fantastic Four First Steps 001.jpg', 'Benjamin Grimm (Earth-828) from Marvel Legends 001.jpg']);
  });

  it('AniList : image du personnage au nom correspondant, jamais l’image par défaut', () => {
    const nodes = [
      { name: { full: 'Chihiro Ogino' }, image: { large: 'https://s4.anilist.co/file/c/1.png' } },
      { name: { full: 'Haku' }, image: { large: 'https://s4.anilist.co/file/default.jpg' } },
    ];
    expect(anilistImage(nodes, ['Chihiro'])).toBe('https://s4.anilist.co/file/c/1.png');
    expect(anilistImage(nodes, ['Haku'])).toBeNull();
  });

  it('film : personnages du wiki seulement ; adresses gardées en cache, sans nouvelle requête', async () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
    const fetchJson = vi.fn(async (url: string) => {
      const q = new URL(url).searchParams;
      if (q.get('list') === 'search') return { query: { search: /Grimm|Thing/.test(q.get('srsearch') || '') ? [{ title: 'Benjamin Grimm (Earth-828)' }] : [] } };
      if (q.get('prop') === 'images|pageimages') return { query: { pages: { 1: { title: 'Benjamin Grimm (Earth-828)', pageimage: 'Benjamin_Grimm_(Earth-828).jpg', images: [{ title: 'File:Benjamin Grimm (Earth-828) from The Fantastic Four First Steps 001.jpg' }] } } } };
      return { query: { pages: { 1: { imageinfo: [{ thumburl: 'https://static.wikia.nocookie.net/a.jpg' }] }, 2: { imageinfo: [{ thumburl: 'https://evil.example/b.jpg' }] } } } };
    });
    const cast = [{ id: 7, name: 'Ebon Moss-Bachrach', role: 'Ben Grimm / The Thing' }, { id: 8, name: 'Pedro Pascal', role: 'Reed Richards' }];
    const refs = await charRefs(cast, info(), { fetchJson, storage });
    expect(refs).toHaveLength(1);
    expect(refs[0]!.person).toMatchObject({ id: 7, name: 'Ben Grimm / The Thing', role: 'Joué par Ebon Moss-Bachrach', charKey: '7:Ben Grimm/The Thing' });
    expect(refs[0]!.images).toEqual([{ url: 'https://static.wikia.nocookie.net/a.jpg', named: true }]);
    const calls = fetchJson.mock.calls.length;
    const again = await charRefs(cast, info(), { fetchJson, storage });
    expect(again).toHaveLength(1);
    expect(fetchJson.mock.calls.length).toBe(calls);
  });

  it('dessin animé : images TMDB du titre en plus, marquées comme images de scène', async () => {
    const refs = await charRefs([{ id: 1, name: 'Zach Tyler Eisen', role: 'Aang (voice)' }], info({ key: 'tv:2', english: 'Avatar', companies: [], animated: true }), {
      fetchJson: async () => ({ query: { search: [] } }), stillsOf: async () => ['https://image.tmdb.org/t/p/w1280/s.jpg'], storage: null,
    });
    expect(refs[0]!.person).toMatchObject({ name: 'Aang', role: 'Voix : Zach Tyler Eisen' });
    expect(refs[0]!.images).toEqual([{ url: 'https://image.tmdb.org/t/p/w1280/s.jpg', named: false }]);
  });
});
