// Accueil personnalisé dans la page : rangées posées dans l'ordre du profil (ui/homeBlocks.ts), rangées ajoutées remplies
// à l'approche (ui/homeCustom.ts) et menu « ⋯ » d'une rangée (ui/homeRowMenu.ts).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sources = vi.hoisted(() => ({ fetchRowTitles: vi.fn(async () => [] as unknown[]) }));
const toastFn = vi.hoisted(() => vi.fn());
vi.mock('../src/data/homeRowSources', () => sources);
vi.mock('../src/ui/avail.js', () => ({ filterAvailable: async (l: unknown[]) => l }));
vi.mock('../src/data/homeFilters', async (orig) => ({ ...(await orig<typeof import('../src/data/homeFilters')>()), keepVisible: (l: unknown[]) => l }));
vi.mock('../src/ui/tiles.js', () => ({ posterCard: (it: { key: string }) => '<div class="card" data-tile="' + it.key + '"><img src="https://img/' + it.key + '.jpg"></div>', observeTiles: () => undefined }));
vi.mock('../src/ui/catalog.js', () => ({ register: (x: unknown) => x, toItem: (r: { id: number }, t: string) => ({ key: t + ':' + r.id }) }));
vi.mock('../src/ui/socialButton.js', () => ({ socialAvailable: () => false }));
vi.mock('../src/data/flags', () => ({ channelsOn: () => false }));
vi.mock('../src/ui/dom.js', () => ({ toast: toastFn }));

import { addRow, consumeLayoutDirty, defaultLayout, getLayout, saveLayout, setHidden, type CustomRow } from '../src/data/homeLayout';
import { arrangeHome, availableBlocks, editEntryHTML } from '../src/ui/homeBlocks';
import { MIN_TITLES, fillCustomRow, mountHomeCustom } from '../src/ui/homeCustom';
import { closeRowMenu, decorate, mountRowMenus, openRowMenu } from '../src/ui/homeRowMenu';

const SLOTS: Record<string, string> = Object.fromEntries(availableBlocks({ social: true, channels: true }).map((id) => [id, '<div id="' + id + '-slot"></div>']));
const custom: CustomRow = { id: 'u1', title: 'Polars', sub: 'IA', src: { k: 'ai', q: 'polars' } };
const titles = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1, media_type: 'movie' }));
const section = (title: string) => '<section class="row-section"><h2 class="row-title">' + title + '</h2></section>';

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
  toastFn.mockClear();
  sources.fetchRowTitles.mockReset();
  closeRowMenu(false);
});

describe('ordre dans la page', () => {
  it('rangées disponibles selon le compte', () => {
    expect(availableBlocks({ social: false, channels: false })).not.toContain('social');
    expect(availableBlocks({ social: false, channels: false })).not.toContain('chan');
    expect(availableBlocks({ social: true, channels: true })).toContain('chan');
  });

  it('pose les rangées dans l’ordre du profil, sans les masquées, l’encart après la troisième, puis l’entrée de l’éditeur', () => {
    const l = addRow(setHidden(defaultLayout(), 'later', true), custom, 'top');
    document.body.innerHTML = '<div class="rows">' + arrangeHome(SLOTS, { social: false, channels: true }, '<div id="promo-slot"></div>', l) + '</div>';
    const ids = [...document.querySelectorAll<HTMLElement>('.hb')].map((e) => e.dataset.hb);
    expect(ids.slice(0, 3)).toEqual(['u1', 'cont', 'scenes']);
    expect(ids).not.toContain('later');
    expect(ids).not.toContain('social');
    expect(document.querySelector('.rows > :nth-child(4)')?.id).toBe('promo-slot');
    expect(document.querySelector('#hc-u1')).not.toBeNull();
    const entry = document.createElement('div');
    entry.innerHTML = editEntryHTML();
    expect(document.querySelector('.rows')?.lastElementChild?.outerHTML).toBe(entry.innerHTML);
  });
});

describe('rangées ajoutées', () => {
  it('remplie avec ses titres, vide si elle en garde trop peu', async () => {
    const slot = document.createElement('div');
    document.body.appendChild(slot);
    sources.fetchRowTitles.mockResolvedValueOnce(titles(MIN_TITLES - 1));
    expect(await fillCustomRow(slot, custom)).toBe(false);
    expect(slot.innerHTML).toBe('');
    sources.fetchRowTitles.mockResolvedValueOnce(titles(5));
    expect(await fillCustomRow(slot, custom)).toBe(true);
    expect(slot.querySelector('h2')?.textContent).toBe('Polars');
    expect(slot.querySelectorAll('[data-tile]')).toHaveLength(5);
  });

  it('montage : remplit les emplacements et branche les menus', async () => {
    await saveLayout(addRow(defaultLayout(), custom, 'top'));
    sources.fetchRowTitles.mockResolvedValue(titles(4));
    document.body.innerHTML = '<main id="main"><div class="rows">' + arrangeHome(SLOTS, { social: false, channels: false }, '') + '</div></main>';
    const rerender = vi.fn();
    mountHomeCustom({ rerender, onScreen: () => true });
    await vi.waitFor(() => expect(document.querySelectorAll('#hc-u1 [data-tile]')).toHaveLength(4));
    await vi.waitFor(() => expect(document.querySelector('[data-hb="u1"] .hb-more')).not.toBeNull());
    mountHomeCustom({ rerender, onScreen: () => true }); // second montage : sans effet de bord
    document.body.innerHTML = '';
    mountHomeCustom({ rerender, onScreen: () => true });
  });
});

describe('menu « ⋯ » d’une rangée', () => {
  const page = () => {
    document.body.innerHTML = '<div class="rows">' + ['cont', 'later', 'ai'].map((id) => '<div class="hb" data-hb="' + id + '">' + section('Rangée ' + id) + '</div>').join('') + '<div id="promo-slot"></div></div>';
    return document.querySelector('.rows') as HTMLElement;
  };
  const deps = { rerender: vi.fn(), social: false, channels: false };
  const order = () => [...document.querySelectorAll<HTMLElement>('.hb')].map((e) => e.dataset.hb);
  const act = async (id: string, name: string) => {
    openRowMenu(document.querySelector('[data-hb-more="' + id + '"]') as HTMLElement, deps);
    (document.querySelector('[data-hb-act="' + name + '"]') as HTMLElement).click();
    await vi.waitFor(() => expect(document.querySelector('.hb-menu')).toBeNull());
    await new Promise((r) => setTimeout(r, 0));
  };

  it('un bouton par titre, une seule fois', () => {
    const rows = page();
    decorate(rows);
    decorate(rows);
    expect(rows.querySelectorAll('.hb-more')).toHaveLength(3);
    expect(rows.querySelector('.hb-more')?.getAttribute('aria-label')).toContain('Rangée cont');
  });

  it('monter et descendre : la page et la disposition suivent, sans redessiner au retour', async () => {
    const rows = page();
    const stop = mountRowMenus(rows, deps);
    await act('ai', 'up');
    expect(order()).toEqual(['cont', 'ai', 'later']);
    await act('cont', 'down');
    expect(order()).toEqual(['ai', 'cont', 'later']);
    expect(getLayout().order.filter((id) => ['ai', 'cont', 'later'].includes(id))).toEqual(['ai', 'cont', 'later']);
    expect(consumeLayoutDirty()).toBe(false);
    stop();
  });

  it('masquer avec « Annuler », retirer une rangée ajoutée', async () => {
    await saveLayout(addRow(defaultLayout(), { ...custom, id: 'ai' as never }, 'top'));
    const rows = page();
    mountRowMenus(rows, deps);
    await act('later', 'hide');
    expect(order()).toEqual(['cont', 'ai']);
    expect(getLayout().hidden).toEqual(['later']);
    const opts = toastFn.mock.calls.at(-1)?.[1] as { action: { run: () => void } };
    opts.action.run();
    await vi.waitFor(() => expect(deps.rerender).toHaveBeenCalled());
    expect(getLayout().hidden).toEqual([]);
  });

  it('retirer une rangée ajoutée ; « Modifier tout l’accueil » ouvre l’éditeur', async () => {
    await saveLayout(addRow(defaultLayout(), custom, 'top'));
    document.body.innerHTML = '<div class="rows"><div class="hb" data-hb="u1">' + section('Polars') + '</div></div>';
    const rows = document.querySelector('.rows') as HTMLElement;
    mountRowMenus(rows, deps);
    openRowMenu(rows.querySelector('.hb-more') as HTMLElement, deps);
    expect(document.querySelector('[data-hb-act="remove"]')).not.toBeNull();
    (document.querySelector('[data-hb-act="remove"]') as HTMLElement).click();
    await vi.waitFor(() => expect(getLayout().rows).toEqual([]));
    expect(rows.querySelector('.hb')).toBeNull();
    page();
    decorate(document.querySelector('.rows') as HTMLElement);
    await act('cont', 'edit');
    expect(location.hash).toBe('#/accueil/modifier');
  });

  it('clavier : flèches dans le menu, Échap le ferme ; clic ailleurs aussi ; clic sur « ⋯ » l’ouvre', () => {
    const rows = page();
    const stop = mountRowMenus(rows, deps);
    const btn = rows.querySelector('.hb-more') as HTMLElement;
    btn.click();
    const menu = document.querySelector('.hb-menu') as HTMLElement;
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    const items = menu.querySelectorAll<HTMLElement>('[role="menuitem"]');
    expect(document.activeElement).toBe(items[0]);
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(items[1]);
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(document.activeElement).toBe(items[items.length - 1]);
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }));
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.querySelector('.hb-menu')).toBeNull();
    expect(document.activeElement).toBe(btn);
    btn.click();
    document.body.click();
    expect(document.querySelector('.hb-menu')).toBeNull();
    stop();
  });
});
