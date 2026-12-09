// Ambiances personnelles : validation, fichier .lstheme, code de partage, import de palette Jellyfin/Emby et Kodi.
import { describe, expect, it } from 'vitest';
import { decodeTheme, encodeTheme, sanitizePalette, themeFile } from '../src/data/palettes';
import { colorsFromCss, colorsFromKodi, guessFromFile, parseCssColor } from '../src/data/themeImport';
import { findPalette, readCustomPalettes, removeCustomPalette, upsertCustomPalette } from '../src/data/theme';

const mine = sanitizePalette({ name: 'Nuit <b>bleue</b>', colors: { bg: '#101418', surface: '#1B222A', text: '#e6edf3', accent: '#3fa7d6' }, fontTitle: 'Fraunces' })!;

describe('ambiance personnelle : validation', () => {
  it('ne garde que 4 couleurs #rrggbb, un nom court sans balise et une police de la liste', () => {
    expect(mine).toMatchObject({ id: 'perso-nuit-bbleue-b', name: 'Nuit bbleue/b', origin: 'perso', base: 'dark', fontTitle: 'Fraunces' });
    expect(mine.colors.surface).toBe('#1b222a');
    expect(sanitizePalette({ name: 'x', colors: { bg: 'red', surface: '#000000', text: '#ffffff', accent: '#ff0000' } })).toBeNull();
    expect(sanitizePalette({ name: 'x', colors: { bg: '#fafafa', surface: '#ffffff', text: '#111111', accent: '#c00000' }, fontTitle: 'Comic' })).toMatchObject({ base: 'light' });
    expect(sanitizePalette({ name: 'x', colors: { bg: '#fafafa', surface: '#ffffff', text: '#111111', accent: '#c00000' }, fontTitle: 'Comic' })!.fontTitle).toBeUndefined();
    expect(sanitizePalette('nope')).toBeNull();
  });

  it('fichier .lstheme et code de partage : aller-retour', () => {
    const file = themeFile(mine);
    expect(JSON.parse(file).format).toBe('laststream-theme/1');
    expect(decodeTheme(file)).toEqual(mine);
    const code = encodeTheme(mine);
    expect(code.startsWith('lstheme1.')).toBe(true);
    expect(decodeTheme(code)).toEqual(mine);
    expect(decodeTheme('https://app.laststream.app/?theme=' + code)).toEqual(mine);
    expect(decodeTheme('lstheme1.abîmé')).toBeNull();
    expect(decodeTheme('{"format":"autre"}')).toBeNull();
  });

  it('stockage : ajout, remplacement par nom, recherche, suppression', () => {
    localStorage.removeItem('laststream.palettes.custom');
    upsertCustomPalette(mine);
    upsertCustomPalette({ ...mine, colors: { ...mine.colors, accent: '#ff0000' } });
    expect(readCustomPalettes()).toHaveLength(1);
    expect(findPalette(mine.id).colors.accent).toBe('#ff0000');
    removeCustomPalette(mine.id);
    expect(findPalette(mine.id).id).toBe('laststream');
  });
});

describe('import de palette', () => {
  it('lit les formats de couleur CSS', () => {
    expect(parseCssColor('#ABC')).toBe('#aabbcc');
    expect(parseCssColor('#11223344')).toBe('#112233');
    expect(parseCssColor('rgba(16, 20, 24, .5)')).toBe('#101418');
    expect(parseCssColor('rgb(255 0 0 / 50%)')).toBe('#ff0000');
    expect(parseCssColor('var(--x)')).toBeNull();
  });

  it('thème CSS Jellyfin/Emby : rôles d’après les noms de variables', () => {
    const css = `/* thème */
:root { --theme-background: #101418; --card-background: rgb(27, 34, 42); --text-color: #e6edf3; --accent-color: #3fa7d6; }
.skinHeader { background: var(--theme-background); }
.button-submit { background: #3fa7d6; color: #fff; }`;
    expect(colorsFromCss(css).find((c) => c.name === '--accent-color')?.hex).toBe('#3fa7d6');
    expect(guessFromFile(css)).toEqual({ colors: { bg: '#101418', surface: '#1b222a', text: '#e6edf3', accent: '#3fa7d6' }, found: 5, source: 'css' });
  });

  it('thème CSS sans variables : rôles d’après les couleurs elles-mêmes', () => {
    const css = 'body{background:#0b0b0f;color:#f0f0f0}.card{background:#16161c}.card{background:#16161c}.btn{background:#e91e63}.x{color:#0b0b0f}';
    const g = guessFromFile(css)!;
    expect(g.colors.bg).toBe('#0b0b0f');
    expect(g.colors.text).toBe('#f0f0f0');
    expect(g.colors.accent).toBe('#e91e63');
    expect(g.colors.surface).toBe('#16161c');
  });

  it('couleurs d’un skin Kodi (AARRGGBB)', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<colors>
  <color name="bg_main">FF0D1117</color>
  <color name="dialog_bg">FF161B22</color>
  <color name="text_white">FFE6EDF3</color>
  <color name="button_focus">FF2F81F7</color>
</colors>`;
    expect(colorsFromKodi(xml)).toHaveLength(4);
    expect(guessFromFile(xml)).toEqual({ colors: { bg: '#0d1117', surface: '#161b22', text: '#e6edf3', accent: '#2f81f7' }, found: 4, source: 'kodi' });
  });

  it('rien d’exploitable : null', () => {
    expect(guessFromFile('.a{display:none}')).toBeNull();
    expect(guessFromFile('<colors></colors>')).toBeNull();
  });
});

