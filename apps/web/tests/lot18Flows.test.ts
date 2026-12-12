// Lot 18 de la migration TypeScript de ui/ : menu des Réglages au clavier et sélecteur mobile, « Où regarder », boutons
// Lecture (épisode d'une fiche, épisode bientôt diffusé, reprise d'une carte).
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  playBest: vi.fn((..._a: unknown[]) => Promise.resolve()),
  tmdb: vi.fn(),
  canonAiredOn: vi.fn(),
}));
vi.mock('../src/player/sessionLoader', () => ({ playBest: h.playBest, closePlayer: vi.fn() }));
vi.mock('../src/data/lt', async (orig) => ({ ...(await orig<typeof import('../src/data/lt')>()), tmdb: h.tmdb }));
vi.mock('../src/data/series', async (orig) => ({ ...(await orig<typeof import('../src/data/series')>()), canonAiredOn: h.canonAiredOn }));

let nav: typeof import('../src/ui/settings-nav');
let prov: typeof import('../src/ui/providers');
let src: typeof import('../src/ui/sources-ui');
let cont: typeof import('../src/ui/continue');
let state: { model: unknown; token: unknown };
let region: string;

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  nav = await import('../src/ui/settings-nav');
  prov = await import('../src/ui/providers');
  src = await import('../src/ui/sources-ui');
  cont = await import('../src/ui/continue');
  ({ state } = (await import('../src/ui/state.js')) as unknown as { state: { model: unknown; token: unknown } });
  region = (await import('../src/data/prefs')).getRegion().code;
});

const active = () => document.activeElement as HTMLElement;
const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

describe('menu des Réglages', () => {
  it('clavier du menu, entrée dans le panneau et retour', () => {
    const cats = ['compte', 'lecture', 'langues'];
    const root = document.createElement('div');
    root.innerHTML = '<div class="set-page"><nav class="set-nav"><ul class="set-nav-list">' +
      cats.map((c) => '<li><button data-set-cat="' + c + '">' + c + '</button></li>').join('') + '</ul></nav>' +
      '<div class="set-main"><section class="set-panel" hidden><button id="ghost">x</button></section>' +
      '<section class="set-panel"><button class="set-back">menu</button>' +
      '<div data-nav><button id="a">a</button><button id="b">b</button></div><div data-nav><input id="i"></div><button id="solo">s</button></section></div></div>';
    document.body.append(root);
    let tv = false;
    nav.bindSettingsNav(root, () => tv);
    nav.syncNav(root, 'lecture');
    const items = Array.from(root.querySelectorAll<HTMLElement>('[data-set-cat]'));
    expect(items.map((b) => b.tabIndex)).toEqual([-1, 0, -1]);
    expect(items[1]!.getAttribute('aria-current')).toBe('true');
    items[1]!.focus();
    key(items[1]!, 'ArrowDown');
    expect(active()).toBe(items[2]);
    key(items[2]!, 'ArrowDown');
    expect(active()).toBe(items[0]);
    key(items[0]!, 'ArrowUp');
    expect(active()).toBe(items[2]);
    key(items[2]!, 'Home');
    expect(active()).toBe(items[0]);
    key(items[0]!, 'End');
    expect(active()).toBe(items[2]);
    expect(items.map((b) => b.tabIndex)).toEqual([-1, -1, 0]);
    key(items[2]!, 'x');
    expect(active()).toBe(items[2]);

    // → : première cible du panneau affiché (ni le panneau masqué, ni le bouton de retour du téléphone).
    expect(nav.firstPanelTarget(root)!.id).toBe('a');
    key(items[2]!, 'ArrowRight');
    expect(active().id).toBe('a');
    // ← : seulement depuis la première cible d'une ligne, jamais depuis un champ.
    root.querySelector<HTMLElement>('#b')!.focus();
    key(active(), 'ArrowLeft');
    expect(active().id).toBe('b');
    root.querySelector<HTMLElement>('#i')!.focus();
    key(active(), 'ArrowLeft');
    expect(active().id).toBe('i');
    root.querySelector<HTMLElement>('#a')!.focus();
    key(active(), 'ArrowLeft');
    expect(active()).toBe(items[1]); // la catégorie active
    root.querySelector<HTMLElement>('#solo')!.focus();
    key(active(), 'ArrowLeft');
    expect(active()).toBe(items[1]);
    // Retour : rend le focus au menu à la télécommande seulement.
    root.querySelector<HTMLElement>('#b')!.focus();
    key(active(), 'Escape');
    expect(active().id).toBe('b');
    tv = true;
    key(active(), 'Escape');
    expect(active()).toBe(items[1]);
    // Hors de la page des Réglages : rien.
    const out = document.createElement('button');
    root.append(out);
    out.focus();
    key(out, 'ArrowLeft');
    expect(active()).toBe(out);
    root.querySelector('.set-panel:not([hidden])')!.remove();
    expect(nav.firstPanelTarget(root)).toBeNull();
    root.remove();
  });

  it('télécommande : le menu ne boucle pas, et → saute une liste masquée par la feuille de style', () => {
    const root = document.createElement('div');
    root.innerHTML = '<div class="set-page"><nav class="set-nav"><ul class="set-nav-list">' +
      '<li><button data-set-cat="a">a</button></li><li><button data-set-cat="b">b</button></li></ul></nav>' +
      '<div class="set-main"><section class="set-panel"><select id="sel" style="display:none"><option>x</option></select>' +
      '<button id="step">◀ x ▶</button></section></div></div>';
    document.body.append(root);
    document.documentElement.dataset.device = 'tv';
    try {
      nav.bindSettingsNav(root, () => true);
      const items = Array.from(root.querySelectorAll<HTMLElement>('[data-set-cat]'));
      items[1]!.focus();
      key(items[1]!, 'ArrowDown');
      expect(active()).toBe(items[1]);
      items[0]!.focus();
      key(items[0]!, 'ArrowUp');
      expect(active()).toBe(items[0]);
      expect(nav.firstPanelTarget(root)!.id).toBe('step');
    } finally {
      delete document.documentElement.dataset.device;
      root.remove();
    }
  });
});

describe('Où regarder', () => {
  it('trie et dédoublonne les fournisseurs, puis remplit la fiche', async () => {
    h.tmdb.mockResolvedValueOnce({ results: { [region]: {
      link: 'https://jw/x',
      flatrate: [{ provider_name: 'B', logo_path: '/b.png', display_priority: 2 }, { provider_name: 'A', logo_path: '/a.png', display_priority: 1 }, { provider_name: 'Z' }],
      ads: [{ provider_name: 'Pluto', logo_path: '/p.png' }],
      buy: [{ provider_name: 'A', logo_path: '/a.png' }],
    } } });
    const pr = await prov.fetchProviders('movie', 77);
    expect(pr.flatrate.map((x) => x.name)).toEqual(['A', 'B']);
    expect(pr.free.map((x) => x.name)).toEqual(['Pluto']);
    const slot = document.createElement('div');
    slot.id = 'f-prov';
    document.getElementById('detail')!.append(slot);
    state.token = 't1';
    await prov.fillProviders({ type: 'movie', id: 77 }, 't1');
    expect(slot.querySelector('a.prov')?.getAttribute('href')).toBe('https://jw/x');
    expect(slot.querySelectorAll('img')).toHaveLength(3);
    slot.remove();
  });
});

describe('boutons Lecture', () => {
  it('épisode d’une fiche, épisode bientôt diffusé et reprise d’une carte', async () => {
    state.model = { type: 'tv', id: 5, name: 'Série' };
    const ep = document.createElement('div');
    ep.className = 'ep';
    ep.dataset.ep = '2:3';
    ep.dataset.air = '2026-12-20';
    ep.innerHTML = '<button data-play>Lire</button>';
    document.body.append(ep);
    const btn = ep.querySelector('button')!;
    expect(src.requestFrom(btn)).toMatchObject({ type: 'tv', id: '5', season: 2, episode: 3, key: 'tv:5' });
    src.playFrom(btn);
    expect(h.playBest).toHaveBeenLastCalledWith(expect.objectContaining({ season: 2, episode: 3 }), btn, { notYetAired: '2026-12-20' });

    h.canonAiredOn.mockResolvedValueOnce({ season: 1, episode: 4, streamId: 's1' });
    const air = document.createElement('button');
    Object.assign(air.dataset, { playKey: 'tv:9', air: '2026-12-21', name: 'Autre', playSeason: '3', playEpisode: '1' });
    await src.playFrom(air);
    expect(h.playBest).toHaveBeenLastCalledWith(expect.objectContaining({ id: '9', season: 1, episode: 4, streamId: 's1' }), air, { notYetAired: '2026-12-21' });

    const card = document.createElement('div');
    Object.assign(card.dataset, { resume: 'movie:12', season: '', episode: '' });
    await cont.resumeCard(card);
    expect(h.playBest).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'movie', id: '12', season: null }), card, expect.objectContaining({ resume: 'auto' }));
    ep.remove();
  });
});
