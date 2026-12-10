// Lien de partage d'une ambiance : lecture de ?theme=, adresse nettoyée, ambiance ajoutée au profil.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/ui/dom.js', () => ({ detailEl: null, toast: vi.fn() }));
vi.mock('../src/data/auth', () => ({ pushPrefs: vi.fn() }));

const { encodeTheme, sanitizePalette } = await import('../src/data/palettes');
const { receiveThemeLink, takeThemeParam } = await import('../src/ui/themeLink');
const { shareLink } = await import('../src/ui/settingsThemeEditor');
const { readCustomPalettes } = await import('../src/data/theme');

const mine = sanitizePalette({ name: 'Nuit', colors: { bg: '#101418', surface: '#1b222a', text: '#e6edf3', accent: '#3fa7d6' } })!;

describe('lien de partage', () => {
  it('le lien porte un code lisible par l’app', () => {
    expect(shareLink(mine)).toMatch(/\?theme=lstheme1\./);
  });

  it('?theme= est lu puis retiré de l’adresse', () => {
    history.replaceState(null, '', '/?theme=' + encodeTheme(mine) + '&x=1#/');
    expect(takeThemeParam()).toEqual(mine);
    expect(location.search).toBe('?x=1');
    expect(location.hash).toBe('#/settings/appearance');
    history.replaceState(null, '', '/?theme=lstheme1.abime');
    expect(takeThemeParam()).toBeNull();
  });

  it('ouvrir le lien ajoute l’ambiance au profil sans l’appliquer', () => {
    localStorage.clear();
    history.replaceState(null, '', '/?theme=' + encodeTheme(mine));
    receiveThemeLink();
    expect(readCustomPalettes().map((p) => p.id)).toEqual(['perso-nuit']);
    expect(localStorage.getItem('laststream.palette')).toBeNull();
  });
});
