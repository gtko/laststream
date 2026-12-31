import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { glideTo } from '../src/remote/glide';
import { isSpatialMoving, spatialMove } from '../src/remote/spatial';
import { isFastScrolling, markUserKeyActivity, onFocusSettle } from '../src/ui/focusSettle';
import { HOME_WINDOW_RADIUS, initHomeVirtualizer, purgeOffscreenImages, syncHomeWindow } from '../src/ui/homeBlocks';
import { holdable, onHoldDown } from '../src/ui/tvHold';

let lg: typeof import('../src/ui/keyLegend');
let routerMod: typeof import('../src/ui/router');
let stateMod: typeof import('../src/ui/state');
let tvNavMod: typeof import('../src/ui/tvNav');

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  window.scrollTo = () => undefined;
  lg = await import('../src/ui/keyLegend');
  routerMod = await import('../src/ui/router');
  stateMod = await import('../src/ui/state');
  tvNavMod = await import('../src/ui/tvNav');
});

function buildHomeRows(rowCount: number, cardsPerRow: number): { zone: HTMLElement; blocks: HTMLElement[]; rows: HTMLElement[][] } {
  const app = document.getElementById('app') as HTMLElement;
  app.replaceChildren();
  const main = document.createElement('main');
  main.id = 'main';
  const rowsWrap = document.createElement('div');
  rowsWrap.className = 'rows';
  const blocks: HTMLElement[] = [];
  const rows: HTMLElement[][] = [];

  for (let r = 0; r < rowCount; r++) {
    const hb = document.createElement('div');
    hb.className = 'hb';
    hb.dataset.hb = 'r' + r;
    const sec = document.createElement('section');
    sec.className = 'row-section';
    const row = document.createElement('div');
    row.className = 'row';
    Object.defineProperty(row, 'scrollWidth', { configurable: true, value: cardsPerRow * 236 });
    Object.defineProperty(row, 'clientWidth', { configurable: true, value: 1200 });
    row.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: r * 300, width: 1200, height: 240 });

    const cards: HTMLElement[] = [];
    for (let c = 0; c < cardsPerRow; c++) {
      const card = document.createElement('div');
      card.className = 'card tile';
      card.setAttribute('role', 'button');
      card.tabIndex = 0;
      card.dataset.tile = `movie:${r * 100 + c}`;
      card.getBoundingClientRect = () => DOMRect.fromRect({ x: c * 236, y: r * 300, width: 220, height: 240 });
      const img = document.createElement('img');
      img.setAttribute('src', `https://image.tmdb.org/t/p/w342/p_${r}_${c}.jpg`);
      card.append(img);
      row.append(card);
      cards.push(card);
    }
    sec.append(row);
    hb.append(sec);
    rowsWrap.append(hb);
    blocks.push(hb);
    rows.push(cards);
  }
  main.append(rowsWrap);
  app.append(main);
  return { zone: app, blocks, rows };
}

beforeEach(() => {
  document.documentElement.dataset.device = 'tv';
  document.documentElement.dataset.tvLite = '1';
  document.getElementById('app')?.replaceChildren();
  document.getElementById('detail')?.replaceChildren();
});

afterEach(() => {
  tvNavMod.clearSiblingShift();
  routerMod.clearViewCache();
  delete document.documentElement.dataset.device;
  delete document.documentElement.dataset.tvLite;
  document.documentElement.classList.remove('has-tv-rail', 'tv-peek-on');
  document.getElementById('app')?.replaceChildren();
  document.getElementById('detail')?.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Navigation TV Android — voies rapides O(1) et rails GPU', () => {
  it('déplacements gauche/droite et haut/bas dans les rangées : 0 getComputedStyle et <= 1 revealCentered', () => {
    tvNavMod.startTvNav(false);
    const { rows } = buildHomeRows(4, 8);
    rows[0]![0]!.focus();

    const gcsSpy = vi.spyOn(window, 'getComputedStyle');
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    let focusInRevealCount = 0;
    const onFocusCheck = () => { if (!isSpatialMoving()) focusInRevealCount++; };
    document.addEventListener('focusin', onFocusCheck);

    expect(spatialMove('right')).toBe(true);
    expect(document.activeElement).toBe(rows[0]![1]);
    expect(spatialMove('right')).toBe(true);
    expect(document.activeElement).toBe(rows[0]![2]);
    expect(spatialMove('down')).toBe(true);
    expect(document.activeElement).toBe(rows[1]![2]);
    expect(spatialMove('up')).toBe(true);
    expect(document.activeElement).toBe(rows[0]![2]);
    expect(spatialMove('left')).toBe(true);
    expect(document.activeElement).toBe(rows[0]![1]);

    document.removeEventListener('focusin', onFocusCheck);
    expect(gcsSpy).not.toHaveBeenCalled();
    expect(focusInRevealCount).toBe(0);
    const rowEl = rows[0]![0]!.parentElement as HTMLElement;
    expect(rowEl.style.transform).toContain('translate3d(');
    expect(rowEl.scrollLeft).toBe(0);
    rafSpy.mockRestore();
  });

  it('glideTo en mode TV glisse une .row par GPU translate3d sans toucher scrollLeft', () => {
    const { rows } = buildHomeRows(1, 10);
    const rowEl = rows[0]![0]!.parentElement as HTMLElement;
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame');

    glideTo(rowEl, 'left', 472);
    expect(rowEl.style.transform).toBe('translate3d(-472px, 0, 0)');
    expect(rowEl.dataset.railX).toBe('472');
    expect(rowEl.scrollLeft).toBe(0);
    expect(rafSpy).not.toHaveBeenCalled();
  });
});

describe('Écartement des voisines borné à ±4 (.is-shift-l / .is-shift-r)', () => {
  it('pose .is-shift-l sur au plus 4 cartes avant et .is-shift-r sur au plus 4 cartes après', () => {
    const { rows } = buildHomeRows(1, 15);
    const cards = rows[0]!;
    tvNavMod.updateSiblingShift(cards[7]!);
    expect(cards.some((c) => /is-shift/.test(c.className))).toBe(false);

    delete document.documentElement.dataset.tvLite;
    tvNavMod.updateSiblingShift(cards[7]!);

    const leftShifted = cards.filter((c) => c.classList.contains('is-shift-l'));
    const rightShifted = cards.filter((c) => c.classList.contains('is-shift-r'));
    expect(leftShifted).toEqual(cards.slice(3, 7));
    expect(rightShifted).toEqual(cards.slice(8, 12));
    expect(cards[0]!.classList.contains('is-shift-l')).toBe(false);
    expect(cards[2]!.classList.contains('is-shift-l')).toBe(false);
    expect(cards[7]!.classList.contains('is-shift-l')).toBe(false);
    expect(cards[7]!.classList.contains('is-shift-r')).toBe(false);
    expect(cards[12]!.classList.contains('is-shift-r')).toBe(false);
    expect(cards[14]!.classList.contains('is-shift-r')).toBe(false);

    tvNavMod.updateSiblingShift(cards[0]!);
    expect(cards.filter((c) => c.classList.contains('is-shift-l'))).toEqual([]);
    expect(cards.filter((c) => c.classList.contains('is-shift-r'))).toEqual(cards.slice(1, 5));

    tvNavMod.clearSiblingShift();
    expect(cards.some((c) => c.classList.contains('is-shift-l') || c.classList.contains('is-shift-r'))).toBe(false);
  });
});

describe('keyLegend mémoïsé et bord gauche O(1)', () => {
  it('évite replaceChildren quand la légende ne change pas et 0 getBoundingClientRect dans une rangée', () => {
    document.documentElement.classList.add('has-tv-rail');
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 0; });
    const { rows } = buildHomeRows(1, 4);
    lg.startKeyLegend('tv');
    const bar = document.querySelector('.key-legend') as HTMLElement;
    const replaceSpy = vi.spyOn(bar, 'replaceChildren');
    rows[0]![1]!.focus();
    const rectSpy1 = vi.spyOn(rows[0]![1]!, 'getBoundingClientRect');
    lg.onLegendKey(new KeyboardEvent('keydown', { key: 'ArrowRight' }), true);
    const countAfterFirst = replaceSpy.mock.calls.length;

    rows[0]![2]!.focus();
    const rectSpy2 = vi.spyOn(rows[0]![2]!, 'getBoundingClientRect');
    lg.onLegendKey(new KeyboardEvent('keydown', { key: 'ArrowRight' }), true);
    expect(replaceSpy.mock.calls.length).toBe(countAfterFirst);
    expect(rectSpy1).not.toHaveBeenCalled();
    expect(rectSpy2).not.toHaveBeenCalled();

    const rectSpy0 = vi.spyOn(rows[0]![0]!, 'getBoundingClientRect');
    const entries0 = lg.legendFor(rows[0]![0]!, 'tv');
    expect(entries0.some((e) => e.keys.includes('◀'))).toBe(true);
    expect(rectSpy0).not.toHaveBeenCalled();
    raf.mockRestore();
  });
});

describe('Virtualisation fenêtrée de l’accueil + data-vsrc + ls-trim-memory', () => {
  it('au changement de ligne, seules les voisines sont rendues tout de suite ; le reste attend une pause', () => {
    vi.useFakeTimers();
    try {
      const { zone, blocks } = buildHomeRows(10, 3);
      initHomeVirtualizer(zone);
      expect(blocks[5]!.dataset.virt).toBe('1');
      blocks[5]!.querySelector<HTMLElement>('.card')!.focus();
      expect([4, 5, 6].map((i) => blocks[i]!.dataset.virt)).toEqual([undefined, undefined, undefined]);
      expect(blocks[8]!.dataset.virt).toBe('1');
      expect(blocks[0]!.dataset.virt).toBeUndefined();
      vi.advanceTimersByTime(400);
      expect(blocks[8]!.dataset.virt).toBeUndefined();
      expect(blocks[0]!.dataset.virt).toBe('1');
    } finally {
      vi.useRealTimers();
    }
  });

  it('hydrate active ± 3, décharge les images hors fenêtre dans data-vsrc, recharge à l’approche, et purge sur ls-trim-memory', () => {
    const { zone, blocks } = buildHomeRows(10, 3);
    expect(HOME_WINDOW_RADIUS).toBe(3);

    syncHomeWindow(zone, 0);
    for (let i = 0; i <= 3; i++) {
      expect(blocks[i]!.dataset.virt).toBeUndefined();
      expect(blocks[i]!.querySelectorAll('img[src]').length).toBe(3);
      expect(blocks[i]!.querySelectorAll('img[data-vsrc]').length).toBe(0);
    }
    for (let i = 4; i < 10; i++) {
      expect(blocks[i]!.dataset.virt).toBe('1');
      expect(blocks[i]!.querySelectorAll('img[src]').length).toBe(0);
      expect(blocks[i]!.querySelectorAll('img[data-vsrc]').length).toBe(3);
    }

    syncHomeWindow(zone, 6);
    for (let i = 0; i <= 2; i++) {
      expect(blocks[i]!.dataset.virt).toBe('1');
      expect(blocks[i]!.querySelectorAll('img[src]').length).toBe(0);
    }
    for (let i = 3; i <= 9; i++) {
      expect(blocks[i]!.dataset.virt).toBeUndefined();
      expect(blocks[i]!.querySelectorAll('img[src]').length).toBe(3);
    }

    initHomeVirtualizer(zone);
    blocks[5]!.querySelector<HTMLElement>('.card')!.focus();
    window.dispatchEvent(new CustomEvent('ls-trim-memory', { detail: { level: 15 } }));
    expect(blocks[5]!.querySelectorAll('img[src]').length).toBe(3);
    expect(blocks[4]!.querySelectorAll('img[src]').length).toBe(3);
    expect(blocks[6]!.querySelectorAll('img[src]').length).toBe(3);
    expect(blocks[2]!.querySelectorAll('img[src]').length).toBe(0);
    expect(blocks[8]!.querySelectorAll('img[src]').length).toBe(0);

    purgeOffscreenImages(zone, 0, 0);
    expect(blocks[0]!.querySelectorAll('img[src]').length).toBe(3);
    expect(blocks[1]!.querySelectorAll('img[src]').length).toBe(0);
  });
});

describe('tvHold : activation immédiate 0 ms sur les boutons non-holdable', () => {
  it('court-circuite les boutons simples, CTA Lecture, onglets et pastilles (defaultPrevented === false)', () => {
    const app = document.getElementById('app') as HTMLElement;
    const slide = document.createElement('div');
    slide.dataset.slideKey = 'movie:99';
    const playBtn = document.createElement('button');
    playBtn.className = 'btn btn-primary';
    playBtn.dataset.heroplay = 'movie:99';
    const tab = document.createElement('button');
    tab.setAttribute('role', 'tab');
    const pill = document.createElement('button');
    pill.className = 'pill';
    slide.append(playBtn, tab, pill);
    app.append(slide);

    for (const el of [playBtn, tab, pill]) {
      expect(holdable(el)).toBe(false);
      const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'target', { value: el });
      onHoldDown(ev, true);
      expect(ev.defaultPrevented).toBe(false);
    }
  });
});

describe('focusSettle : détection défilement rapide et stabilisation', () => {
  it('signale isFastScrolling sur appuis rapprochés et retarde onFocusSettle jusqu’à l’arrêt', () => {
    vi.useFakeTimers();
    const app = document.getElementById('app') as HTMLElement;
    const btnA = document.createElement('button');
    const btnB = document.createElement('button');
    app.append(btnA, btnB);
    const settled = vi.fn();
    const stop = onFocusSettle(settled, 200);

    btnA.focus();
    markUserKeyActivity();
    vi.advanceTimersByTime(100);
    markUserKeyActivity();
    expect(isFastScrolling()).toBe(true);
    btnB.focus();
    vi.advanceTimersByTime(150);
    expect(settled).not.toHaveBeenCalled();

    vi.advanceTimersByTime(120);
    expect(isFastScrolling()).toBe(false);
    expect(settled).toHaveBeenCalledTimes(1);
    expect(settled).toHaveBeenCalledWith(btnB);
    stop();
  });
});

describe('router : cache LRU de retour instantané sur les vues de parcours', () => {
  it('conserve et restaure le DOM + le focus d’un hub (#/films) au retour depuis une autre route', () => {
    const detail = document.getElementById('detail') as HTMLElement;
    const marker = document.createElement('button');
    marker.id = 'cached-film-card';
    marker.textContent = 'Film gardé';
    detail.replaceChildren(marker);
    detail.hidden = false;
    stateMod.state.inDetail = true;
    stateMod.state.curHash = '#/films';
    marker.focus();

    location.hash = '#/';
    routerMod.route();
    expect(detail.childNodes.length).toBe(0);

    location.hash = '#/films';
    routerMod.route();
    const restored = document.getElementById('cached-film-card');
    expect(restored).toBe(marker);
    expect(document.activeElement).toBe(marker);
  });
});
