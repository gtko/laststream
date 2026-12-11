// Bandeau de l'accueil à la télécommande (mode TV) : gauche / droite vont au bouton voisin, puis au titre voisin en gardant
// le focus sur le bouton de même rang ; le focus survit au nouveau rendu d'une diapositive.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/ui/catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/ui/catalog')>()),
  getDetail: vi.fn(async () => ({ trailer: 'abc', trailerVO: false })),
}));
vi.mock('../src/sources/load', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/sources/load')>()),
  prefetchSources: vi.fn(),
}));

let catalog: typeof import('../src/ui/catalog');
let hero: typeof import('../src/ui/hero');
let state: { inDetail: boolean };

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  if (!('ResizeObserver' in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() { /* sans effet */ } disconnect() { /* sans effet */ } };
  }
  catalog = await import('../src/ui/catalog');
  hero = await import('../src/ui/hero');
  state = (await import('../src/ui/state.js')).state as unknown as typeof state;
});

beforeEach(() => {
  state.inDetail = false;
  document.getElementById('app')!.innerHTML = '';
  document.documentElement.dataset.device = 'tv';
});

afterEach(() => {
  hero.stopHero();
  delete document.documentElement.dataset.device;
});

function mount(ids: number[]) {
  const items = ids.map((id) => catalog.register(catalog.toItem({
    id, title: 'Film ' + id, poster_path: '/p.jpg', backdrop_path: '/b' + id + '.jpg', release_date: '2020-01-01',
    vote_average: 7.5, genre_ids: [28], overview: 'Un synopsis.',
  }, 'movie')));
  document.getElementById('app')!.innerHTML = hero.heroCarousel(items);
  hero.initHero(items);
  return items;
}

const buttons = () => Array.from(document.querySelectorAll<HTMLElement>('.hero-slide.is-current .hero-actions :is(button, a[href]):not([disabled])'));
const shownKey = () => (hero.currentHeroItem() as unknown as { key: string }).key;
const press = (el: HTMLElement, key: string) => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e;
};
const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));

describe('bandeau à la télécommande', () => {
  it('droite : le bouton voisin d’abord (la touche reste à la navigation de la page)', () => {
    mount([11, 12, 13]);
    // Deux boutons au moins (Lecture et Plus d'infos quand une source existe) : on ajoute le second s'il manque.
    if (buttons().length < 2) document.querySelector('.hero-slide.is-current .hero-actions')!.insertAdjacentHTML('beforeend', '<button type="button" class="btn">x</button>');
    const list = buttons();
    const shown = shownKey();
    const e = press(list[0]!, 'ArrowRight');
    expect(e.defaultPrevented).toBe(false);
    expect(shownKey()).toBe(shown);
  });

  it('au bord droit : titre suivant, focus sur le bouton de même rang ; au bord gauche, la touche va au menu (rail TV)', async () => {
    mount([21, 22, 23]);
    const list = buttons();
    const last = list[list.length - 1]!;
    last.focus();
    const shown = shownKey();
    const e = press(last, 'ArrowRight');
    expect(e.defaultPrevented).toBe(true);
    expect(shownKey()).not.toBe(shown);
    await frame();
    const now = buttons();
    expect(document.activeElement).toBe(now[Math.min(list.length - 1, now.length - 1)]);
    const next = shownKey();
    const left = press(now[0]!, 'ArrowLeft');
    expect(left.defaultPrevented).toBe(false);
    expect(shownKey()).toBe(next);
  });

  it('nouveau rendu de la diapositive : le bouton choisi garde le focus', () => {
    const items = mount([31, 32]);
    const first = buttons()[0]!;
    first.focus();
    hero.refreshSlide((items[0] as unknown as { key: string }).key);
    expect(document.activeElement).not.toBe(first);
    expect(document.activeElement).toBe(buttons()[0]);
  });

  it('hors mode TV : gauche / droite changent de titre comme avant', () => {
    delete document.documentElement.dataset.device;
    mount([41, 42, 43]);
    const shown = shownKey();
    const e = press(buttons()[0]!, 'ArrowRight');
    expect(e.defaultPrevented).toBe(true);
    expect(shownKey()).not.toBe(shown);
  });
});
