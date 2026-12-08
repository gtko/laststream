import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  document.body.innerHTML = '<div id="app"></div><div id="detail"></div><div id="modal"><div class="modal"></div></div><div id="modal-body"></div><button id="modal-close"></button><div id="toast"></div>';
});

vi.mock('../src/data/channels', async (orig) => {
  const real = await orig<typeof import('../src/data/channels')>();
  return { ...real, searchChannels: vi.fn(), browseChannels: vi.fn() };
});

import * as data from '../src/data/channels';
import { Discover, hitHTML, looksLikeLink, TYPE_DELAY_MS } from '../src/ui/channels/discover';

const CH = 'UCsXVk37bltHxD1rDPwtNM8Q';
const hit = (over: Partial<data.ChannelHit> = {}): data.ChannelHit => ({ platform: 'yt', id: CH, name: 'Science', avatar: 'https://yt3.ggpht.com/a', meta: '1 k abonnés', live: false, ...over });
const search = vi.mocked(data.searchChannels);
const browse = vi.mocked(data.browseChannels);

function setup(tab: 'yt' | 'tw' = 'yt') {
  const root = document.createElement('div');
  root.innerHTML = '<input id="ch-q"><div id="ch-results"></div>';
  document.body.appendChild(root);
  const followed = vi.fn();
  const failed = vi.fn();
  const state = { tab };
  const d = new Discover({ root: () => root, tab: () => state.tab, followed, failed });
  return { root, d, followed, failed, state };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  localStorage.clear();
  data.resetChannelsForTests();
  search.mockReset();
  browse.mockReset();
  browse.mockResolvedValue({ hits: [hit()], twitch: true });
});
afterEach(() => { document.body.innerHTML = ''; vi.useRealTimers(); });

describe('recherche et découverte de chaînes', () => {
  it('reconnaît un lien, un @pseudo ou un identifiant', () => {
    expect(looksLikeLink('https://youtube.com/@x')).toBe(true);
    expect(looksLikeLink('@science')).toBe(true);
    expect(looksLikeLink(CH)).toBe(true);
    expect(looksLikeLink('science étonnante')).toBe(false);
  });

  it('carte : avatar, direct, bouton Suivre ou Suivie', () => {
    const off = hitHTML(hit({ live: true, meta: '' }), new Set());
    expect(off).toContain('ch-hit-live');
    expect(off).toContain('YouTube');
    expect(off).toContain('aria-pressed="false"');
    expect(hitHTML(hit({ platform: 'tw', id: 'abc', meta: '' }), new Set(['tw:abc']))).toContain('Twitch');
    expect(hitHTML(hit(), new Set(['yt:' + CH]))).toContain('aria-pressed="true"');
  });

  it('découverte par thème, squelette puis cartes, une seule requête par clé', async () => {
    const { root, d } = setup();
    const p = d.load();
    expect(root.querySelector('[aria-busy="true"]')).not.toBeNull();
    await p;
    expect(browse).toHaveBeenCalledWith('yt', 'sciences');
    expect(root.querySelectorAll('.ch-hit')).toHaveLength(1);
    expect(root.querySelectorAll('[data-ch-theme]').length).toBeGreaterThan(5);
    await d.load();
    expect(browse).toHaveBeenCalledTimes(1);
    expect(d.click(root.querySelector('[data-ch-theme="cuisine"]') as Element)).toBe(true);
    await flush();
    expect(browse).toHaveBeenLastCalledWith('yt', 'cuisine');
  });

  it('recherche après la frappe, effacer revient à la découverte', async () => {
    vi.useFakeTimers();
    search.mockResolvedValue({ hits: [], twitch: true });
    const { root, d } = setup();
    d.type('sc');
    await vi.advanceTimersByTimeAsync(TYPE_DELAY_MS + 5);
    expect(search).toHaveBeenCalledWith('sc', 'yt');
    expect(root.textContent).toContain('Aucune chaîne trouvée');
    expect(root.querySelector('[data-ch-theme]')).toBeNull();
    d.setQuery('sc');
    d.setQuery('https://youtu.be/x');
    expect(search).toHaveBeenCalledTimes(1);
    expect(d.click(root.querySelector('[data-ch-clear]') as Element)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(d.q).toBe('');
    expect(browse).toHaveBeenCalled();
  });

  it('Entrée : un lien est suivi directement, un nom lance la recherche', () => {
    search.mockResolvedValue({ hits: [], twitch: true });
    const { d } = setup();
    expect(d.submit('@science')).toBe(false);
    expect(d.submit('science')).toBe(true);
    expect(search).toHaveBeenCalledWith('science', 'yt');
  });

  it('Twitch non configuré : message et suivi par nom exact', async () => {
    browse.mockResolvedValue({ hits: [], twitch: false });
    const { root, d } = setup('tw');
    await d.load();
    expect(browse).toHaveBeenCalledWith('tw', 'sciences');
    expect(root.textContent).toContain('pas encore disponible');
    expect(d.submit('zerator')).toBe(false);
  });

  it('panne : message d’erreur ; réponse périmée ignorée', async () => {
    browse.mockRejectedValueOnce(new Error('x'));
    const { root, d } = setup();
    await d.load();
    expect(root.querySelector('.is-err')).not.toBeNull();
    browse.mockResolvedValue({ hits: [hit()], twitch: true });
    const p = d.load(true);
    d.stop();
    await p;
    expect(d.hits).toBeNull();
  });

  it('suivre puis ne plus suivre d’un clic', async () => {
    const { root, d, followed, failed } = setup();
    await d.load();
    const btn = () => root.querySelector('[data-ch-follow]') as Element;
    expect(d.click(btn())).toBe(true);
    await flush();
    expect(data.getChannels()).toEqual([{ p: 'yt', id: CH, n: 'Science' }]);
    expect(followed).toHaveBeenCalledWith('Science est suivie.', false, '[data-ch-follow="yt:' + CH + '"]');
    await d.toggleFollow('yt:' + CH);
    expect(data.getChannels()).toEqual([]);
    await d.toggleFollow('yt:UCinconnuxxxxxxxxxxxxxxx');
    expect(d.click(document.createElement('div'))).toBe(false);
    expect(failed).not.toHaveBeenCalled();
  });
});
