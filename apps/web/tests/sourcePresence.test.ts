import { describe, expect, it } from 'vitest';
import { addonsKnown, configSig, countEnabledAddons, decideMode } from '../src/mediaServers/presence';
import { ownedHomeFilter, ownedKeysOf } from '../src/mediaServers/owned';

/* Sans source qui puisse lire un titre, « Lecture » et « Télécharger » laissent la place à « Bande-annonce ». */
describe('présence de sources', () => {
  it('compte seulement les extensions amont activées avec une adresse', () => {
    expect(countEnabledAddons(undefined)).toBe(0);
    expect(countEnabledAddons([
      { type: 'upstream', url: 'https://a/manifest.json' },
      { type: 'upstream', url: 'https://b/manifest.json', enabled: false },
      { type: 'upstream', url: '' },
      { type: 'torznab', url: 'https://c' },
    ])).toBe(1);
  });

  it('extensions : connues par la config retenue, inconnues si elle a changé', () => {
    expect(addonsKnown('', null)).toBe(false);
    expect(addonsKnown('abc', { sig: configSig('abc'), n: 0 })).toBe(false);
    expect(addonsKnown('abc', { sig: configSig('abc'), n: 2 })).toBe(true);
    expect(addonsKnown('abc', null)).toBeNull();
    expect(addonsKnown('abd', { sig: configSig('abc'), n: 0 })).toBeNull();
  });

  it('mode : extension (ou inconnu) → tout ; serveurs seuls → ce que je possède ; rien → aucune', () => {
    expect(decideMode(0, true)).toBe('open');
    expect(decideMode(0, null)).toBe('open');
    expect(decideMode(2, true)).toBe('open');
    expect(decideMode(1, false)).toBe('owned');
    expect(decideMode(0, false)).toBe('none');
  });
});

describe('titres possédés', () => {
  it('clés TMDB comme celles de l’app, plus IMDb', () => {
    expect(ownedKeysOf({ type: 'movie', tmdb: 550, imdb: 'tt0137523' })).toEqual(['movie:550', 'imdb:tt0137523']);
    expect(ownedKeysOf({ type: 'tv' })).toEqual([]);
  });

  it('accueil filtré seulement en mode « owned », option active et index lus', () => {
    const set = new Set(['movie:550']);
    expect(ownedHomeFilter('open', true, set)).toBeNull();
    expect(ownedHomeFilter('owned', false, set)).toBeNull();
    expect(ownedHomeFilter('owned', true, null)).toBeNull();
    const f = ownedHomeFilter('owned', true, set)!;
    expect(f('movie:550')).toBe(true);
    expect(f('movie:551')).toBe(false);
  });
});
