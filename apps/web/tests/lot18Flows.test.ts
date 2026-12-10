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
  it('clavier, sélecteur mobile et choix d’une catégorie', () => {
    const cats = ['compte', 'lecture', 'langues'];
    const root = document.createElement('div');
    root.innerHTML = '<nav class="set-nav"><div class="set-nav-list">' +
      cats.map((c) => '<button data-set-cat="' + c + '"><svg data-c="' + c + '"></svg><span class="set-nav-t">' + c.toUpperCase() + '</span></button>').join('') +
      '</div></nav><div class="set-sel"><button data-set-sel aria-expanded="false"><i data-sel-ic></i><b data-sel-name></b><small data-sel-pos></small></button>' +
      '<div class="set-sel-l" hidden>' + cats.map((c) => '<button data-set-opt="' + c + '">' + c + '</button>').join('') + '</div></div><p class="out">x</p>';
    document.body.append(root);
    const onPick = vi.fn();
    nav.bindSettingsNav(root, onPick);
    nav.syncNav(root, 'lecture');
    expect(root.querySelector('[data-sel-name]')!.textContent).toBe('LECTURE');
    expect(root.querySelector('[data-sel-ic] svg')!.getAttribute('data-c')).toBe('lecture');
    expect(root.querySelector('[data-sel-pos]')!.textContent).toContain('2');
    const items = Array.from(root.querySelectorAll<HTMLElement>('[data-set-cat]'));
    items[1]!.focus();
    key(items[1]!, 'ArrowDown');
    expect(active()).toBe(items[2]);
    key(items[2]!, 'ArrowDown');
    expect(active()).toBe(items[0]);
    key(items[0]!, 'End');
    expect(active()).toBe(items[2]);
    key(items[2]!, 'x');
    const sel = root.querySelector<HTMLElement>('[data-set-sel]')!;
    key(sel, 'ArrowDown');
    expect(sel.getAttribute('aria-expanded')).toBe('true');
    expect(active().dataset.setOpt).toBe('lecture');
    key(active(), 'Home');
    expect(active().dataset.setOpt).toBe('compte');
    key(active(), 'Escape');
    expect(active()).toBe(sel);
    sel.click();
    expect(sel.getAttribute('aria-expanded')).toBe('true');
    root.querySelector<HTMLElement>('.set-sel-l')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: root.querySelector('.out') }));
    expect(sel.getAttribute('aria-expanded')).toBe('false');
    sel.click();
    key(active(), 'Tab');
    expect(sel.getAttribute('aria-expanded')).toBe('false');
    sel.click();
    sel.click();
    expect(sel.getAttribute('aria-expanded')).toBe('false');
    sel.click();
    root.querySelector<HTMLElement>('[data-set-opt="langues"]')!.click();
    expect(onPick).toHaveBeenCalledWith('langues');
    sel.click();
    root.querySelector<HTMLElement>('.out')!.click();
    expect(sel.getAttribute('aria-expanded')).toBe('false');
    root.remove();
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
