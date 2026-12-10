import { describe, expect, it } from 'vitest';
import { hasCopy, showCinemaPlay } from '../src/ui/cinemaSources';
import { setMediaStorage } from '../src/mediaServers/store';
import type { LoadedSources } from '../src/sources/load';

/* Fiche « Au cinéma » : « Lecture » apparaît si une source a déjà une copie du film. */
const M = { type: 'movie' as const, id: 1001, name: 'L’île des souvenirs', key: 'movie:1001' };
const loaded = (n: number, extra: Partial<LoadedSources> = {}): LoadedSources =>
  ({ imdb: 'tt1', views: Array.from({ length: n }, () => ({})) as LoadedSources['views'], pending: [], ...extra });

describe('fiche au cinéma', () => {
  it('sans aucune source : aucune recherche, pas de Lecture', async () => {
    setMediaStorage(localStorage);
    localStorage.clear();
    let asked = 0;
    expect(await hasCopy(M, async () => { asked++; return loaded(3); })).toBe(false);
    expect(asked).toBe(0);
    setMediaStorage(undefined);
  });

  it('avec une extension : Lecture seulement si des copies reviennent', async () => {
    localStorage.clear();
    localStorage.setItem('laststream.lastaddon', JSON.stringify({ base: '', config: 'CFG' }));
    const { reloadSettings } = await import('../src/data/config');
    reloadSettings();
    const { configSig } = await import('../src/mediaServers/presence');
    localStorage.setItem('laststream.sourcePresence', JSON.stringify({ sig: configSig('CFG'), n: 1 }));
    expect(await hasCopy(M, async () => loaded(2))).toBe(true);
    expect(await hasCopy(M, async () => loaded(0))).toBe(false);
    expect(await hasCopy(M, async () => loaded(2, { notYetDigital: true }))).toBe(false);
    expect(await hasCopy(M, async () => { throw new Error('réseau'); })).toBe(false);
    localStorage.clear();
    reloadSettings();
  });

  it('serveurs seuls : Lecture si le film est dans leur index', async () => {
    const { addServer, saveIndex } = await import('../src/mediaServers/store');
    setMediaStorage(localStorage);
    localStorage.clear();
    addServer({ id: 'ms-c', kind: 'jellyfin', name: 'J', url: 'https://j.local', token: 't', enabled: true, addedAt: 1 });
    await saveIndex({ serverId: 'ms-c', at: 1, titles: [{ type: 'movie', tmdb: 1001, title: 'X', key: 'k' }] });
    expect(await hasCopy(M, async () => loaded(0))).toBe(true);
    expect(await hasCopy({ ...M, id: 1002, key: 'movie:1002' }, async () => loaded(5))).toBe(false);
    setMediaStorage(undefined);
  });

  it('ajoute Lecture devant Me prévenir, qui passe en secondaire, une seule fois', () => {
    const root = document.createElement('div');
    root.innerHTML = '<div id="f-actions"><button class="btn btn-primary btn-pill is-cinema">Me prévenir</button></div>';
    expect(showCinemaPlay(root)).toBe(true);
    expect(showCinemaPlay(root)).toBe(false);
    const btns = root.querySelectorAll('#f-actions > button');
    expect(btns[0]!.hasAttribute('data-play')).toBe(true);
    expect(btns[1]!.classList.contains('btn-ghost')).toBe(true);
    expect(root.querySelectorAll('[data-play]').length).toBe(1);
  });
});
