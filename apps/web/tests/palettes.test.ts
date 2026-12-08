// Ambiances : tous les textes restent lisibles (AA), quels que soient la palette et l'accent.
import { describe, expect, it } from 'vitest';
import { contrastRatio, ensureContrast, mix, paletteById, paletteTokens, PALETTES } from '../src/data/palettes';
import { PRESETS } from '../src/data/theme';
import { applyPrefs, snapshotPrefs } from '../src/data/prefsSync';

describe('ambiances : contrastes', () => {
  for (const p of PALETTES) {
    it(p.name + ' : textes AA sur le fond et sur les surfaces, texte lisible sur l’accent', () => {
      for (const accent of [p.colors.accent, ...PRESETS.map((x) => x.accent.toLowerCase())]) {
        const k = paletteTokens(p, accent);
        for (const tok of ['--text', '--soft', '--muted', '--dim']) expect(contrastRatio(k[tok]!, k['--bg']!)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(k['--text']!, k['--surface']!)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(k['--input-border']!, k['--bg']!)).toBeGreaterThanOrEqual(3);
      }
      const k = paletteTokens(p);
      expect(contrastRatio(k['--on-accent']!, k['--accent']!)).toBeGreaterThanOrEqual(4.5);
    });
  }

  it('Laststream reprend exactement les jetons de styles.css', () => {
    const k = paletteTokens(paletteById('laststream'));
    expect([k['--bg'], k['--surface'], k['--text'], k['--muted'], k['--dim'], k['--accent'], k['--on-accent']]).toEqual(
      ['#0c0b11', '#17151f', '#f4f2f7', '#c9c4d6', '#a19dae', '#ff5a36', '#0c0b11'],
    );
  });

  it('identifiant inconnu : Laststream', () => {
    expect(paletteById('inconnue').id).toBe('laststream');
  });

  it('mix et ensureContrast', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(contrastRatio(ensureContrast('#555555', '#000000', 4.5, '#ffffff'), '#000000')).toBeGreaterThanOrEqual(4.5);
  });
});

describe('ambiance : synchronisée avec le profil', () => {
  it('envoyée et relue ; absente pour un profil = Laststream', () => {
    localStorage.setItem('laststream.palette', 'gruvbox');
    expect(snapshotPrefs().palette).toBe('gruvbox');
    applyPrefs({ palette: 'nord' });
    expect(localStorage.getItem('laststream.palette')).toBe('nord');
    applyPrefs({ autoplay: true });
    expect(localStorage.getItem('laststream.palette')).toBe('laststream');
  });
});
