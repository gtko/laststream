import { describe, expect, it } from 'vitest';
import { displayTitle, logoRank, showsOriginal } from '../src/data/titles';

const FR = { lang: 'fr', region: 'FR', preferOriginal: false };
const tr = (iso_639_1: string, iso_3166_1: string, name: string) => ({ iso_639_1, iso_3166_1, data: { name, title: name } });

describe('titre du pays du profil', () => {
  it('garde le titre original quand la France n’a pas de traduction (See, et pas le titre québécois)', () => {
    const see = { name: 'Jour noir', original_name: 'See', original_language: 'en', translations: { translations: [tr('fr', 'CA', 'Jour noir'), tr('fr', 'FR', '')] } };
    expect(displayTitle(see, FR)).toBe('See');
    expect(showsOriginal(see, 'See')).toBe(true);
  });

  it('prend la traduction française d’un film étranger', () => {
    const film = { title: 'Au nom d’un autre', original_title: 'En nombre de otro', original_language: 'es', translations: { translations: [tr('fr', 'FR', 'Au nom d’un autre')] } };
    expect(displayTitle(film, FR)).toBe('Au nom d’un autre');
    expect(showsOriginal(film, 'Au nom d’un autre')).toBe(false);
  });

  it('sans liste de traductions, garde le titre rendu par TMDB', () => {
    expect(displayTitle({ title: 'Au nom d’un autre', original_title: 'En nombre de otro', original_language: 'es' }, FR)).toBe('Au nom d’un autre');
  });

  it('un original non latin sans traduction du pays reste traduit', () => {
    const anime = { title: 'Le Voyage de Chihiro', original_title: '千と千尋の神隠し', original_language: 'ja', translations: { translations: [] } };
    expect(displayTitle(anime, FR)).toBe('Le Voyage de Chihiro');
    expect(displayTitle(anime, { ...FR, preferOriginal: true })).toBe('Le Voyage de Chihiro');
  });

  it('le réglage « titres originaux » force la VO latine', () => {
    const film = { title: 'Au nom d’un autre', original_title: 'En nombre de otro', original_language: 'es', translations: { translations: [tr('fr', 'FR', 'Au nom d’un autre')] } };
    expect(displayTitle(film, { ...FR, preferOriginal: true })).toBe('En nombre de otro');
  });
});

describe('logo qui montre le titre affiché', () => {
  it('titre traduit : logo français seulement, jamais celui de la VO', () => {
    expect(logoRank('fr', 'es', false, 'fr')).toBe(0);
    expect(logoRank('es', 'es', false, 'fr')).toBeNull();
    expect(logoRank(null, 'es', false, 'fr')).toBeNull();
  });

  it('titre original : logo de la langue d’origine puis sans langue, jamais le logo français', () => {
    expect(logoRank('en', 'en', true, 'fr')).toBe(0);
    expect(logoRank(null, 'en', true, 'fr')).toBe(1);
    expect(logoRank('fr', 'en', true, 'fr')).toBeNull();
  });
});
