// Lien direct (LAST-1677) : adresse http(s) ou magnet, lu tout de suite ; un magnet passe par le débrideur de la médiathèque.
import { afterEach, describe, expect, it } from 'vitest';
import { directStream, linkKey, parseDirectLink } from '../src/mediaServers/directLink';

afterEach(() => localStorage.removeItem('ls.mediaServers.v1'));

describe('lien direct', () => {
  it('lit une adresse de vidéo et en tire le nom du fichier', () => {
    expect(parseDirectLink('  https://cdn.exemple.fr/films/Le%20Film.mkv?t=1 ')).toEqual({ kind: 'url', url: 'https://cdn.exemple.fr/films/Le%20Film.mkv?t=1', name: 'Le Film.mkv' });
    expect(parseDirectLink('ftp://x/y.mkv')).toBeNull();
    expect(parseDirectLink('https://user:pass@x.fr/a.mkv')).toBeNull();
    expect(parseDirectLink('pas un lien')).toBeNull();
  });

  it('lit un magnet en hexadécimal ou en base 32', () => {
    const hex = 'c12fe1c06bba254a9dc9f519b335aa7c1367a88a';
    expect(parseDirectLink('magnet:?xt=urn:btih:' + hex.toUpperCase() + '&dn=Dune.2021.mkv')).toEqual({ kind: 'magnet', hash: hex, name: 'Dune.2021.mkv' });
    expect(parseDirectLink('magnet:?xt=urn:btih:YEX6DQDLXISUVHOJ6UM3GNNKPQJWPKEK')).toMatchObject({ kind: 'magnet', hash: hex });
    expect(parseDirectLink('magnet:?xt=urn:btih:court')).toBeNull();
  });

  it('une adresse devient une source prête à lire', async () => {
    const { stream, name } = await directStream({ kind: 'url', url: 'https://cdn.exemple.fr/a.mp4', name: 'a.mp4' });
    expect(name).toBe('a.mp4');
    expect(stream.url).toBe('https://cdn.exemple.fr/a.mp4');
  });

  it('un magnet sans débrideur explique quoi ajouter', async () => {
    await expect(directStream({ kind: 'magnet', hash: 'c12fe1c06bba254a9dc9f519b335aa7c1367a88a', name: 'x' })).rejects.toThrow(/débrideur/);
  });

  it('clé de progression stable', () => {
    const a = parseDirectLink('https://x.fr/a.mkv')!;
    expect(linkKey(a)).toBe(linkKey(parseDirectLink('https://x.fr/a.mkv')!));
    expect(linkKey(a)).not.toBe(linkKey(parseDirectLink('https://x.fr/b.mkv')!));
  });
});
