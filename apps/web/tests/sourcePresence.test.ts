import { describe, expect, it, vi } from 'vitest';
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

describe('lecture selon les sources (appareil)', () => {
  it('sans config ni serveur : rien n’est lisible ; option d’accueil mémorisée', async () => {
    const { setMediaStorage } = await import('../src/mediaServers/store');
    const owned = await import('../src/mediaServers/owned');
    setMediaStorage(localStorage);
    localStorage.clear();
    expect(owned.canPlayTitle('movie:550')).toBe(false);
    owned.setOwnedOnly(false);
    expect(owned.getOwnedOnly()).toBe(false);
    owned.setOwnedOnly(true);
    expect(owned.getOwnedOnly()).toBe(true);
    setMediaStorage(undefined);
  });

  it('serveur seul : lisible seulement si le titre est dans son index', async () => {
    const { addServer, saveIndex, setMediaStorage } = await import('../src/mediaServers/store');
    const owned = await import('../src/mediaServers/owned');
    setMediaStorage(localStorage);
    localStorage.clear();
    addServer({ id: 'ms-1', kind: 'plex', name: 'Plex', url: 'https://plex.local', token: 't', enabled: true, addedAt: 1 });
    await saveIndex({ serverId: 'ms-1', at: 1, titles: [{ type: 'movie', tmdb: 550, imdb: 'tt0137523', title: 'Fight Club', key: '1' }] });
    await vi.waitFor(() => expect(owned.ownsTitle('movie:550')).toBe(true));
    expect(owned.canPlayTitle('movie:550')).toBe(true);
    expect(owned.canPlayTitle('movie:551')).toBe(false);
    expect(owned.ownsTitle('movie:9', 'tt0137523')).toBe(true);
    setMediaStorage(undefined);
  });
});
