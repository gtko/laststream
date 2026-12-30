import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let state: typeof import('../src/ui/state').state;
let hv: typeof import('../src/ui/hover').hv;
let zoom: typeof import('../src/ui/ficheZoom');
let nav: (route: () => void) => void;
let motion = true;
let animated: Element[] = [];
let settleAnimations = true;

const detail = () => document.getElementById('detail') as HTMLElement;
const stage = () => document.querySelector<HTMLElement>('.fz');
const idle = () => vi.waitFor(() => { expect(stage()).toBeNull(); }, { timeout: 3000 });

function art(img: HTMLImageElement, ok = true) {
  Object.defineProperty(img, 'complete', { configurable: true, value: ok });
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: ok ? 300 : 0 });
  Object.defineProperty(img, 'naturalHeight', { configurable: true, value: ok ? 450 : 0 });
  return img;
}

function tile(key = 'movie:1') {
  const t = document.createElement('a');
  t.dataset.open = key;
  t.dataset.tile = key;
  t.innerHTML = '<div class="card-media"><img src="https://img.test/p.jpg" alt=""></div>';
  art(t.querySelector('img') as HTMLImageElement);
  document.body.append(t);
  return t;
}

function renderFiche(ok = true) {
  detail().innerHTML = '<article class="fiche"><div class="f-bg"><img src="https://img.test/b.jpg" alt=""></div></article>';
  art(detail().querySelector('.f-bg > img') as HTMLImageElement, ok);
}

function onFiche(hash = '#/movie/1') {
  renderFiche();
  state.inDetail = true;
  state.kind = 'fiche';
  state.curHash = hash;
}

function go(hash: string, route: () => void) {
  history.replaceState(null, '', hash);
  nav(route);
}

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  Element.prototype.getBoundingClientRect = function rect(this: Element) {
    const full = this.classList.contains('f-bg');
    const [x, y, width, height] = full ? [0, 0, innerWidth, innerHeight] : [100, 100, 120, 180];
    return { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height, toJSON: () => ({}) };
  };
  HTMLImageElement.prototype.decode = () => Promise.resolve();
  Element.prototype.animate = function animate(this: Element) {
    animated.push(this);
    return { finished: settleAnimations ? Promise.resolve() : new Promise(() => {}) } as unknown as Animation;
  } as typeof Element.prototype.animate;
  ({ state } = await import('../src/ui/state'));
  ({ hv } = await import('../src/ui/hover'));
  zoom = await import('../src/ui/ficheZoom');
  zoom.initFicheZoom(() => motion);
  ({ nav } = (await import('../src/ui/motionHooks')).motionHooks);
});

beforeEach(() => {
  document.querySelectorAll('a[data-tile], #hovercard').forEach((el) => el.remove());
  detail().innerHTML = '';
  state.inDetail = false;
  state.kind = '';
  state.curHash = '#/';
  state.popping = false;
  state.byKey.set('movie:1', { type: 'movie', id: 1, name: 'Un', backdrop: 'https://img.test/b.jpg' });
  motion = true;
  settleAnimations = true;
  animated = [];
});

describe('géométrie du zoom', () => {
  const area = { x: 0, y: 0, w: 1600, h: 900 };
  it('part de l’affiche et finit au plein écran', () => {
    const from = { x: 100, y: 200, w: 160, h: 240 };
    expect(zoom.rectAt(from, area, 0)).toEqual(from);
    expect(zoom.rectAt(from, area, 1)).toEqual(area);
    expect(zoom.boxTransform(area, area)).toBe('translate(0px, 0px) scale(1, 1)');
    expect(zoom.zoomEase(0)).toBe(0);
    expect(zoom.zoomEase(1)).toBe(1);
  });

  it('garde les proportions de l’image et couvre toujours le cadre', () => {
    for (const r of [{ x: 0, y: 0, w: 160, h: 240 }, { x: 0, y: 0, w: 900, h: 500 }, area]) {
      const [tx, ty, kx, ky] = (zoom.artTransform(r, area, 1600, 2400).match(/-?[\d.]+(?:e-?\d+)?/g) as string[]).map(Number) as [number, number, number, number];
      const sx = r.w / area.w;
      const sy = r.h / area.h;
      expect(kx * sx).toBeCloseTo(ky * sy, 6);
      expect(tx).toBeLessThanOrEqual(0.001);
      expect(ty).toBeLessThanOrEqual(0.001);
      expect(tx * sx + 1600 * kx * sx).toBeGreaterThanOrEqual(r.w - 0.001);
      expect(ty * sy + 2400 * ky * sy).toBeGreaterThanOrEqual(r.h - 0.001);
    }
  });
});

describe('ouverture d’une fiche', () => {
  it('agrandit l’affiche cliquée puis affiche la fiche', async () => {
    tile().click();
    const route = vi.fn(() => renderFiche(false));
    go('#/movie/1', route);
    expect(route).not.toHaveBeenCalled();
    expect(stage()?.querySelectorAll('.fz-art')).toHaveLength(2);
    expect(document.documentElement.classList.contains('is-morphing')).toBe(true);
    await idle();
    expect(route).toHaveBeenCalledOnce();
    expect(animated.some((el) => el.classList.contains('fz-box'))).toBe(true);
    expect(document.documentElement.classList.contains('is-morphing')).toBe(false);
  });

  it('part de la carte de survol même si le clic est relayé à la tuile', async () => {
    const t = tile();
    const card = document.createElement('div');
    card.id = 'hovercard';
    card.innerHTML = '<div class="hc-media"><img src="https://img.test/large.jpg" alt=""></div>';
    art(card.querySelector('img') as HTMLImageElement);
    document.body.append(card);
    hv.key = 'movie:1';
    hv.tile = t;
    card.querySelector('img')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    t.click();
    go('#/movie/1', () => renderFiche());
    expect(stage()?.querySelector('img')?.src).toBe('https://img.test/large.jpg');
    await idle();
  });

  it('retour pendant le zoom : l’écran de départ reste en place', () => {
    settleAnimations = false;
    tile().click();
    const route = vi.fn();
    go('#/movie/1', route);
    state.popping = true;
    go('#/', route);
    expect(route).not.toHaveBeenCalled();
    expect(stage()).toBeNull();
    expect(state.popping).toBe(false);
  });

  it('autre page pendant le zoom : elle s’ouvre tout de suite', () => {
    settleAnimations = false;
    tile().click();
    const route = vi.fn();
    go('#/movie/1', route);
    go('#/settings', route);
    expect(route).toHaveBeenCalledOnce();
    expect(stage()).toBeNull();
  });

  it('sans affiche, ou animations coupées : changement direct', () => {
    const route = vi.fn();
    go('#/movie/1', route);
    expect(route).toHaveBeenCalledTimes(1);
    motion = false;
    tile().click();
    go('#/movie/1', route);
    expect(route).toHaveBeenCalledTimes(2);
    expect(stage()).toBeNull();
  });
});

describe('retour en arrière', () => {
  it('ramène l’image dans l’affiche de l’accueil', async () => {
    tile();
    onFiche();
    const route = vi.fn(() => { detail().innerHTML = ''; state.curHash = '#/'; });
    go('#/', route);
    await idle();
    expect(route).toHaveBeenCalledOnce();
    expect(animated.some((el) => el.classList.contains('fz-box'))).toBe(true);
  });

  it('affiche absente : simple fondu', async () => {
    onFiche('#/movie/7');
    go('#/', () => { detail().innerHTML = ''; state.curHash = '#/'; });
    await idle();
    expect(animated.some((el) => el.classList.contains('fz-box'))).toBe(false);
  });

  it('vers la page d’où la fiche a été ouverte, une fois son affiche rendue', async () => {
    state.curHash = '#/films';
    state.inDetail = true;
    const first = tile();
    first.click();
    go('#/movie/1', () => onFiche());
    await idle();
    first.remove();
    animated = [];
    go('#/films', () => { detail().innerHTML = ''; state.curHash = '#/films'; setTimeout(tile, 30); });
    await idle();
    expect(animated.some((el) => el.classList.contains('fz-box'))).toBe(true);
  });

  it('de la fiche vers une autre page : pas de zoom', () => {
    onFiche();
    const route = vi.fn();
    go('#/person/12', route);
    expect(route).toHaveBeenCalledOnce();
    expect(stage()).toBeNull();
  });
});
