// Scène culte introuvable dans les sous-titres en ligne : réplique cherchée dans les sous-titres calés sur la copie
// disponible (empreinte et nom du fichier), sur l'appareil. Réseau simulé.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyDeps, copyLangs, sceneInCopy } from '../src/player/sceneInCopy';
import { fetchSubtitleText } from '../src/data/subtitleText';
import type { SourceView } from '../src/sources/info';

const orig = { ...copyDeps };
afterEach(() => { Object.assign(copyDeps, orig); vi.unstubAllGlobals(); });

const view = { filename: 'Shrek.2001.1080p.mkv', sizeBytes: 2e9 } as SourceView;
const scene = { lines: ['Ogres are like onions.', 'Les ogres, c’est comme les oignons.'], before: 25, after: 35 };
const SRT_FR = '1\n00:27:49,061 --> 00:27:51,120\nLes ogres, c\'est comme les oignons,\n\n2\n00:27:51,196 --> 00:27:55,292\nIls puent ?\n';

describe('réplique cherchée dans la copie disponible', () => {
  it('langues : interface, anglais, français, sans doublon', () => {
    expect(copyLangs('fr-FR')).toEqual(['fr', 'en']);
    expect(copyLangs('de')).toEqual(['de', 'en', 'fr']);
  });

  it('sous-titres de la copie (empreinte du serveur local, nom du fichier) : moment retrouvé', async () => {
    copyDeps.serverAlive = async () => true;
    copyDeps.fetchOpenSubParams = async () => ({ hash: 'abc', size: 123 });
    const query = vi.fn();
    copyDeps.fetchExternalSubtitles = async (q) => { query(q); return [{ id: 'x', lang: 'fre', url: 'https://subs.test/fr.srt' }] as never; };
    copyDeps.fetchSubtitleText = async () => SRT_FR;
    const at = await sceneInCopy({ view, url: 'https://cdn.test/shrek.mkv', imdb: 'tt0126029', scene, signal: new AbortController().signal });
    expect(at).toBeCloseTo(1669.061, 2);
    expect(query).toHaveBeenCalledWith({ type: 'movie', id: 'tt0126029', hash: 'abc', size: 123, filename: 'Shrek.2001.1080p.mkv' });
  });

  it('moment estimé (`near`) : réplique retenue seulement à quelques minutes de lui', async () => {
    copyDeps.serverAlive = async () => false;
    copyDeps.fetchExternalSubtitles = async () => [{ id: 'x', lang: 'fre', url: 'https://subs.test/fr.srt' }] as never;
    copyDeps.fetchSubtitleText = async () => SRT_FR;
    const signal = new AbortController().signal;
    expect(await sceneInCopy({ view, url: 'u', imdb: 'tt0126029', scene, signal, near: 1660 })).toBeCloseTo(1669.061, 2);
    expect(await sceneInCopy({ view, url: 'u', imdb: 'tt0126029', scene, signal, near: 6000 })).toBeNull();
  });

  it('sans serveur local, sans sous-titre lisible ou sans identifiant IMDb : null', async () => {
    copyDeps.serverAlive = async () => false;
    copyDeps.fetchExternalSubtitles = async () => [{ id: 'x', lang: 'en', url: 'https://subs.test/en.srt' }] as never;
    copyDeps.fetchSubtitleText = async () => { throw new Error('réseau'); };
    const signal = new AbortController().signal;
    expect(await sceneInCopy({ view, url: 'u', imdb: 'tt0126029', scene, signal })).toBeNull();
    expect(await sceneInCopy({ view, url: 'u', imdb: '', scene, signal })).toBeNull();
  });

  it('texte d’un fichier de sous-titres : succès seulement', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(url.endsWith('ok') ? 'WEBVTT' : 'x', { status: url.endsWith('ok') ? 200 : 404 })));
    expect(await fetchSubtitleText('https://subs.test/ok')).toBe('WEBVTT');
    await expect(fetchSubtitleText('https://subs.test/ko')).rejects.toThrow('subtitle_http_404');
  });
});
