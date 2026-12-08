// Tri à la main de « Ma liste » (ui/listReorder.js) : souris, appui long au doigt, OK maintenu à la télécommande.
// La grille est simulée : 3 colonnes de cases 100 × 150, positions calculées d'après l'ordre dans le DOM.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ctx = vi.hoisted(() => ({ cancelLongPress: vi.fn(), ctxTarget: vi.fn((el: Element) => ({ kind: 'title', el })), openCtx: vi.fn() }));
vi.mock('../src/ui/ctxmenu.js', () => ctx);

import { arrowTarget, cellsOf, columnsOf, enableReorder, HOLD_KEY_MS, HOLD_TOUCH_MS, keysOf } from '../src/ui/listReorder';
import { state } from '../src/ui/state.js';

const COLS = 3;
const W = 100;
const H = 150;
let grid: HTMLElement;
let stop: () => void;
let drops: Array<{ keys: string[]; moved: string }>;

/** Position d'une case : d'après sa place parmi les cases, sans compter le décalage d'animation. */
function slot(el: Element): { left: number; top: number } {
  const i = cellsOf(grid).indexOf(el as HTMLElement);
  return { left: (i % COLS) * W, top: Math.floor(i / COLS) * H };
}

function build(keys: string[], wrap = false): void {
  grid.innerHTML = keys.map((k) => {
    const tile = '<div role="button" tabindex="0" class="card tile" data-tile="' + k + '"><span class="card-media"></span><button class="t-more">•••</button></div>';
    return wrap ? '<div class="lib-cell">' + tile + '</div>' : tile;
  }).join('') + '<p class="end">Fin de la liste</p>';
}

function pointer(type: string, target: EventTarget, x: number, y: number, pointerType = 'mouse', button = 0): Event {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button });
  Object.defineProperty(e, 'pointerType', { value: pointerType });
  target.dispatchEvent(e);
  return e;
}

const key = (type: string, k: string, target: EventTarget, extra: KeyboardEventInit = {}): KeyboardEvent => {
  const e = new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...extra });
  target.dispatchEvent(e);
  return e;
};

const tile = (k: string): HTMLElement => grid.querySelector('[data-tile="' + k + '"]') as HTMLElement;
const center = (k: string): [number, number] => {
  const cell = cellsOf(grid).find((c) => c.contains(tile(k)))!;
  const s = slot(cell);
  return [s.left + W / 2, s.top + H / 2];
};

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<section><div id="lib-grid"></div></section>';
  grid = document.getElementById('lib-grid') as HTMLElement;
  Object.defineProperty(HTMLElement.prototype, 'offsetTop', { configurable: true, get(this: HTMLElement) { return grid.contains(this) && cellsOf(grid).includes(this) ? slot(this).top : 0; } });
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const cell = grid.contains(this) ? cellsOf(grid).find((c) => c.contains(this)) : undefined;
    const s = cell ? slot(cell) : { left: 0, top: 0 };
    return { left: s.left, top: s.top, right: s.left + W, bottom: s.top + H, width: W, height: H, x: s.left, y: s.top, toJSON: () => ({}) } as DOMRect;
  };
  window.scrollBy = vi.fn() as unknown as typeof window.scrollBy;
  Element.prototype.scrollIntoView = () => undefined;
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 2000 });
  drops = [];
  state.suppressClick = false;
  state.reordering = false;
  ctx.openCtx.mockClear();
  ctx.cancelLongPress.mockClear();
});

afterEach(() => {
  stop?.();
  vi.useRealTimers();
});

const arm = (): void => { stop = enableReorder(grid, (keys: string[], moved: string) => drops.push({ keys, moved })); };

describe('outils', () => {
  it('flèches : ±1 à l’horizontale, une ligne à la verticale, rien hors de la grille', () => {
    expect(arrowTarget(4, 9, 3, 'ArrowLeft')).toBe(3);
    expect(arrowTarget(4, 9, 3, 'ArrowRight')).toBe(5);
    expect(arrowTarget(4, 9, 3, 'ArrowUp')).toBe(1);
    expect(arrowTarget(4, 9, 3, 'ArrowDown')).toBe(7);
    expect(arrowTarget(0, 9, 3, 'ArrowLeft')).toBe(-1);
    expect(arrowTarget(7, 9, 3, 'ArrowDown')).toBe(-1);
    expect(arrowTarget(4, 9, 3, 'Enter')).toBe(-1);
  });

  it('colonnes : cases alignées sur la première ligne', () => {
    build(['movie:1', 'movie:2', 'movie:3', 'movie:4']);
    expect(columnsOf(cellsOf(grid))).toBe(3);
    expect(columnsOf([])).toBe(1);
    expect(keysOf(grid)).toEqual(['movie:1', 'movie:2', 'movie:3', 'movie:4']);
  });
});

describe('souris : glisser-déposer', () => {
  it('glisser la première affiche sur la troisième la met à sa place, et le clic qui suit est ignoré', () => {
    build(['movie:1', 'movie:2', 'movie:3', 'tv:4']);
    arm();
    const [x, y] = center('movie:1');
    pointer('pointerdown', tile('movie:1'), x, y);
    pointer('pointermove', document, x + 3, y); // sous le seuil : rien ne bouge
    expect(tile('movie:1').classList.contains('is-dragging')).toBe(false);
    const [tx, ty] = center('movie:3');
    const move = pointer('pointermove', document, tx, ty);
    expect(move.defaultPrevented).toBe(true);
    expect(state.reordering).toBe(true);
    expect(keysOf(grid)).toEqual(['movie:2', 'movie:3', 'movie:1', 'tv:4']);
    pointer('pointermove', document, tx + 1, ty); // reste sur sa nouvelle case
    pointer('pointerup', document, tx, ty);
    expect(drops).toEqual([{ keys: ['movie:2', 'movie:3', 'movie:1', 'tv:4'], moved: 'movie:1' }]);
    expect(state.suppressClick).toBe(true);
    expect(state.reordering).toBe(false);
    expect(tile('movie:1').classList.contains('is-lifted')).toBe(false);
    vi.advanceTimersByTime(500);
    expect(state.suppressClick).toBe(false);
  });

  it('remonter une affiche vers le début, puis la reposer à sa place : aucun enregistrement', () => {
    build(['movie:1', 'movie:2', 'movie:3']);
    arm();
    const [x, y] = center('movie:3');
    pointer('pointerdown', tile('movie:3'), x, y);
    const [tx, ty] = center('movie:1');
    pointer('pointermove', document, tx, ty);
    expect(keysOf(grid)).toEqual(['movie:3', 'movie:1', 'movie:2']);
    const [bx, by] = center('movie:2');
    pointer('pointermove', document, bx, by);
    expect(keysOf(grid)).toEqual(['movie:1', 'movie:2', 'movie:3']);
    pointer('pointerup', document, bx, by);
    expect(drops).toEqual([]);
  });

  it('bouton droit, bouton « ••• » ou zone hors affiche : pas de glisser', () => {
    build(['movie:1', 'movie:2']);
    arm();
    pointer('pointerdown', tile('movie:1'), 50, 75, 'mouse', 2);
    pointer('pointerdown', tile('movie:1').querySelector('.t-more')!, 50, 75);
    pointer('pointerdown', grid.querySelector('.end')!, 50, 75);
    pointer('pointermove', document, 150, 75);
    pointer('pointerup', document, 150, 75);
    expect(keysOf(grid)).toEqual(['movie:1', 'movie:2']);
    expect(drops).toEqual([]);
  });

  it('près du bas de l’écran, la page défile pendant le glisser', () => {
    build(['movie:1', 'movie:2']);
    arm();
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    pointer('pointerdown', tile('movie:1'), 50, 75);
    pointer('pointermove', document, 50, 1990);
    const step = raf.mock.calls[0]?.[0] as FrameRequestCallback;
    step(0);
    expect(window.scrollBy).toHaveBeenCalledWith(0, expect.any(Number));
    pointer('pointermove', document, 50, 1000);
    raf.mockClear();
    step(0); // loin des bords : plus de défilement
    expect(raf).not.toHaveBeenCalled();
    pointer('pointerup', document, 50, 1000);
    raf.mockRestore();
  });

  it('les affiches dans une case (œil de partage) se déplacent avec leur case', () => {
    build(['movie:1', 'movie:2'], true);
    arm();
    pointer('pointerdown', tile('movie:2'), 150, 75);
    pointer('pointermove', document, 50, 75);
    pointer('pointerup', document, 50, 75);
    expect(drops[0]?.keys).toEqual(['movie:2', 'movie:1']);
    expect(grid.firstElementChild?.classList.contains('lib-cell')).toBe(true);
  });
});

describe('doigt : appui long puis glisser', () => {
  it('appui long soulève l’affiche (sans menu), puis le glisser la déplace et bloque le défilement', () => {
    build(['movie:1', 'movie:2', 'movie:3']);
    arm();
    pointer('pointerdown', tile('movie:1'), 50, 75, 'touch');
    vi.advanceTimersByTime(HOLD_TOUCH_MS);
    expect(ctx.cancelLongPress).toHaveBeenCalled();
    expect(tile('movie:1').classList.contains('is-lifted')).toBe(true);
    const tm = new Event('touchmove', { bubbles: true, cancelable: true });
    tile('movie:1').dispatchEvent(tm);
    expect(tm.defaultPrevented).toBe(true);
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    tile('movie:1').dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
    pointer('pointermove', document, 250, 75, 'touch');
    expect(keysOf(grid)).toEqual(['movie:2', 'movie:3', 'movie:1']);
    pointer('pointerup', document, 250, 75, 'touch');
    expect(drops[0]?.moved).toBe('movie:1');
    expect(ctx.openCtx).not.toHaveBeenCalled();
  });

  it('appui long relâché sans bouger : le menu de l’affiche s’ouvre comme avant', () => {
    build(['movie:1', 'movie:2']);
    arm();
    pointer('pointerdown', tile('movie:2'), 150, 75, 'touch');
    vi.advanceTimersByTime(HOLD_TOUCH_MS);
    pointer('pointerup', document, 150, 75, 'touch');
    expect(ctx.openCtx).toHaveBeenCalledTimes(1);
    expect(tile('movie:2').classList.contains('is-lifted')).toBe(false);
    expect(drops).toEqual([]);
  });

  it('le doigt qui bouge avant la fin de l’appui long fait défiler la page : rien n’est soulevé', () => {
    build(['movie:1', 'movie:2']);
    arm();
    pointer('pointerdown', tile('movie:1'), 50, 75, 'touch');
    pointer('pointermove', document, 50, 120, 'touch');
    vi.advanceTimersByTime(HOLD_TOUCH_MS);
    expect(tile('movie:1').classList.contains('is-lifted')).toBe(false);
    const tm = new Event('touchmove', { bubbles: true, cancelable: true });
    tile('movie:1').dispatchEvent(tm);
    expect(tm.defaultPrevented).toBe(false);
    pointer('pointerup', document, 50, 120, 'touch');
    expect(ctx.openCtx).not.toHaveBeenCalled();
  });

  it('appui court : ni soulevé ni menu (le clic ouvre la fiche)', () => {
    build(['movie:1']);
    arm();
    pointer('pointerdown', tile('movie:1'), 50, 75, 'touch');
    pointer('pointerup', document, 50, 75, 'touch');
    expect(state.suppressClick).toBe(false);
    expect(ctx.openCtx).not.toHaveBeenCalled();
  });
});

describe('télécommande : OK maintenu', () => {
  it('appui court sur OK : ouvre la fiche', () => {
    build(['movie:1', 'movie:2']);
    arm();
    const click = vi.fn();
    tile('movie:1').addEventListener('click', click);
    const down = key('keydown', 'Enter', tile('movie:1'));
    expect(down.defaultPrevented).toBe(true);
    key('keyup', 'Enter', tile('movie:1'));
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('OK maintenu soulève l’affiche, les flèches la déplacent, OK la pose', () => {
    build(['movie:1', 'movie:2', 'movie:3', 'movie:4', 'movie:5']);
    arm();
    const click = vi.fn();
    tile('movie:1').addEventListener('click', click);
    key('keydown', 'Enter', tile('movie:1'));
    key('keydown', 'Enter', tile('movie:1'), { repeat: true });
    vi.advanceTimersByTime(HOLD_KEY_MS);
    expect(tile('movie:1').classList.contains('is-lifted')).toBe(true);
    expect(document.querySelector('.lib-reorder-live')?.textContent).toContain('Affiche soulevée');
    key('keydown', 'Enter', tile('movie:1'), { repeat: true }); // OK toujours enfoncé
    key('keyup', 'Enter', tile('movie:1'));
    expect(click).not.toHaveBeenCalled();
    const right = key('keydown', 'ArrowRight', tile('movie:1'));
    expect(right.defaultPrevented).toBe(true);
    expect(keysOf(grid)).toEqual(['movie:2', 'movie:1', 'movie:3', 'movie:4', 'movie:5']);
    expect(document.querySelector('.lib-reorder-live')?.textContent).toBe('Position 2 sur 5');
    key('keydown', 'ArrowDown', tile('movie:1'));
    expect(keysOf(grid)).toEqual(['movie:2', 'movie:3', 'movie:4', 'movie:5', 'movie:1']);
    key('keydown', 'ArrowDown', tile('movie:1')); // dernière ligne : ne bouge plus
    key('keydown', 'Enter', tile('movie:1'));
    expect(drops).toEqual([{ keys: ['movie:2', 'movie:3', 'movie:4', 'movie:5', 'movie:1'], moved: 'movie:1' }]);
    expect(document.querySelector('.lib-reorder-live')?.textContent).toBe('Affiche posée en position 5 sur 5');
    expect(tile('movie:1').classList.contains('is-lifted')).toBe(false);
  });

  it('Retour annule : l’affiche revient à sa place, rien n’est enregistré', () => {
    build(['movie:1', 'movie:2', 'movie:3']);
    arm();
    key('keydown', 'Enter', tile('movie:2'));
    vi.advanceTimersByTime(HOLD_KEY_MS);
    key('keydown', 'ArrowLeft', tile('movie:2'));
    expect(keysOf(grid)).toEqual(['movie:2', 'movie:1', 'movie:3']);
    const esc = key('keydown', 'Escape', tile('movie:2'));
    expect(esc.defaultPrevented).toBe(true);
    expect(keysOf(grid)).toEqual(['movie:1', 'movie:2', 'movie:3']);
    expect(grid.lastElementChild?.classList.contains('end')).toBe(true);
    expect(drops).toEqual([]);
  });

  it('Tab pose l’affiche et laisse le focus partir', () => {
    build(['movie:1', 'movie:2']);
    arm();
    key('keydown', 'Enter', tile('movie:1'));
    vi.advanceTimersByTime(HOLD_KEY_MS);
    key('keydown', 'ArrowRight', tile('movie:1'));
    const tab = key('keydown', 'Tab', tile('movie:1'));
    expect(tab.defaultPrevented).toBe(false);
    expect(drops[0]?.keys).toEqual(['movie:2', 'movie:1']);
  });

  it('autres touches ou modificateurs : la grille laisse faire', () => {
    build(['movie:1']);
    arm();
    expect(key('keydown', 'ArrowRight', tile('movie:1')).defaultPrevented).toBe(false);
    expect(key('keydown', 'Enter', tile('movie:1'), { ctrlKey: true }).defaultPrevented).toBe(false);
  });

  it('désactiver le tri pendant un déplacement remet tout en place', () => {
    build(['movie:1', 'movie:2']);
    arm();
    key('keydown', 'Enter', tile('movie:1'));
    vi.advanceTimersByTime(HOLD_KEY_MS);
    key('keydown', 'ArrowRight', tile('movie:1'));
    stop();
    expect(keysOf(grid)).toEqual(['movie:1', 'movie:2']);
    expect(state.reordering).toBe(false);
    stop = () => undefined;
  });
});
