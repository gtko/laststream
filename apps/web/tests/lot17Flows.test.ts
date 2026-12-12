// Lot 17 de la migration TypeScript de ui/ : panneaux du lecteur TV (pistes, chaînes), enrichissement des tuiles,
// choix du logo et classification d'âge du catalogue.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let tiles: typeof import('../src/ui/tiles');
let catalog: typeof import('../src/ui/catalog');
let panels: typeof import('../src/ui/tvPanels');
let state: { byKey: Map<string, unknown> };
let region: string;

const origIO = (window as unknown as { IntersectionObserver?: unknown }).IntersectionObserver;

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  tiles = await import('../src/ui/tiles');
  catalog = await import('../src/ui/catalog');
  panels = await import('../src/ui/tvPanels');
  ({ state } = (await import('../src/ui/state.js')) as unknown as { state: { byKey: Map<string, unknown> } });
  region = (await import('../src/data/prefs')).getRegion().code;
});
afterAll(() => { (window as unknown as { IntersectionObserver?: unknown }).IntersectionObserver = origIO; });

const key = (target: Element | null, k: string) => ({ key: k, target }) as unknown as KeyboardEvent;
const active = () => document.activeElement as HTMLElement;

describe('catalogue', () => {
  it('logo : celui qui montre le titre affiché, PNG d’abord, sinon aucun', () => {
    const logos = [
      { iso_639_1: 'de', file_path: '/de.png' },
      { iso_639_1: null, file_path: '/none.png' },
      { iso_639_1: 'en', file_path: '/en.png' },
      { iso_639_1: 'fr', file_path: '/fr.svg' },
      { iso_639_1: 'fr', file_path: '/fr.png' },
    ] as never;
    expect(catalog.pickLogo(logos, 'w500', 'en', true)).toContain('/en.png'); // titre original : logo de la VO
    expect(catalog.pickLogo(logos, 'w500', 'en', false)).toContain('/fr.png'); // titre traduit : logo français
    expect(catalog.pickLogo([{ iso_639_1: 'es', file_path: '/es.png' }] as never, 'w500', 'es', false)).toBe(''); // titre en texte
  });
  it('classification d’un film : première certification non vide de la région', () => {
    const raw = { release_dates: { results: [{ iso_3166_1: region, release_dates: [{ certification: '' }, { certification: '12' }] }] } };
    expect(catalog.certification(raw, 'movie')).toBe('12');
  });
});

describe('tuiles', () => {
  it('enrichit les tuiles : fournisseur, badge de nouveauté, logo, puis rafraîchit les badges', () => {
    const today = new Date().toISOString().slice(0, 10);
    state.byKey.set('movie:1', { key: 'movie:1', type: 'movie', id: 1, name: 'Dune', date: today });
    tiles.infoStore.set('movie:1', { provider: { logo: 'https://img/n.png', name: 'Netflix' }, logo: 'https://img/logo.png' });
    const host = document.createElement('div');
    host.innerHTML = '<div data-tile="movie:1" data-plain="1" data-variant="logo" aria-label="Dune"><div class="card-media"></div>' +
      '<span class="t-prov"></span><span class="t-title">Dune</span></div>';
    document.body.append(host);
    tiles.applyEnrich('movie:1');
    const el = host.firstElementChild as HTMLElement;
    expect(el.querySelector('.t-prov img')?.getAttribute('title')).toBe('Netflix');
    expect(el.querySelector('.t-badge')?.textContent).toBe('Nouveau film');
    expect(el.querySelector('img.t-logo')?.getAttribute('alt')).toBe('Dune');
    expect(el.getAttribute('aria-label')).toContain('Netflix');
    expect(() => tiles.refreshNewBadges()).not.toThrow();
    host.remove();
  });
  it('observe les tuiles paresseuses et n’enrichit que celles qui apparaissent', () => {
    let cb: ((e: Array<{ isIntersecting: boolean; target: Element }>) => void) | null = null;
    const observe = vi.fn();
    const unobserve = vi.fn();
    (window as unknown as { IntersectionObserver: unknown }).IntersectionObserver = class {
      constructor(f: typeof cb) { cb = f; }
      observe = observe;
      unobserve = unobserve;
    };
    state.byKey.set('movie:2', { key: 'movie:2', type: 'movie', id: 2, name: 'X', noImage: true });
    const host = document.createElement('div');
    host.innerHTML = '<div data-tile="movie:2"><div class="card-media no-img"></div></div><div data-tile="zz:9" data-lazy></div>';
    tiles.observeTiles(host);
    const lazy = host.querySelector('[data-lazy]')!;
    expect(observe).toHaveBeenCalledWith(lazy);
    cb!([{ isIntersecting: false, target: lazy }, { isIntersecting: true, target: lazy }]);
    expect(unobserve).toHaveBeenCalledWith(lazy);
  });
});

const opt = (pre: string, n: number, sel = 0) => Array.from({ length: n }, (_, i) => ({ id: pre + i, label: 'Piste ' + pre + i, selected: i === sel }));

describe('panneau des pistes', () => {
  it('garde le focus en redessinant et passe d’une colonne à l’autre au clavier', () => {
    const el = document.createElement('div');
    document.body.append(el);
    panels.renderTracksPanel(el, { audio: opt('a', 2), subs: opt('s', 3), levels: opt('q', 2), channelName: 'TF1' });
    panels.focusTracks(el, 'sub');
    expect(active().dataset.pitem).toBe('sub');
    const pid = active().dataset.pid;
    panels.renderTracksPanel(el, { audio: opt('a', 2), subs: opt('s', 3, 1), levels: opt('q', 2) });
    expect(active().dataset.pid).toBe(pid);
    expect(panels.tracksKey(el, key(active(), 'ArrowLeft'))).toBe(true);
    expect(active().dataset.pitem).toBe('audio');
    expect(panels.tracksKey(el, key(active(), 'ArrowRight'))).toBe(true);
    expect(active().dataset.pitem).toBe('sub');
    el.remove();
  });
});

describe('panneau des chaînes', () => {
  it('chaîne en cours, clavier, favoris, puces et focus conservé au rafraîchissement', () => {
    const favs: string[] = [];
    const onPick = vi.fn();
    const list = [
      { id: 'a', name: 'TF1', num: 1 },
      { id: 'b', name: 'France 2', num: 2 },
      { id: 'c', name: 'beIN SPORTS 1', cat: 'Sport' },
    ];
    const el = document.createElement('div');
    document.body.append(el);
    const p = panels.mountChannelsPanel(el, {
      channels: () => list,
      currentId: () => 'b',
      favs: () => favs,
      toggleFav: (id) => { favs.push(id); },
      logoHTML: () => '<i></i>',
      nowNext: () => ({ cur: { title: 'JT', start: 0, stop: 4e9 } }),
      ensureEpg: () => Promise.resolve(),
      onPick,
    });
    p.focusCurrent();
    expect(active().dataset.pid).toBe('b');
    expect(p.key(key(active(), 'ArrowDown'))).toBe(true);
    expect(active().dataset.pid).toBe('c');
    p.refresh();
    expect(active().dataset.pid).toBe('c');
    expect(p.key(key(active(), 'ArrowRight'))).toBe(true);
    expect(active().matches('.cp-fav')).toBe(true);
    p.refresh();
    expect(active().matches('.cp-fav')).toBe(true);
    (el.querySelector('[data-chip="sport"]') as HTMLButtonElement).click();
    expect(p.ids()).toEqual(['c']);
    p.dispose();
    el.remove();
  });
});
