// « OK maintenu » en mode TV, partout où l'application a un menu : appui court = action habituelle, appui long = menu,
// avec un contour qui se remplit pendant l'appui (variante A, 2026-12-12).
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let hold: typeof import('../src/ui/tvHold');
let ring: typeof import('../src/ui/holdRing');
let REMOTE_SKIP: string;
let stateMod: typeof import('../src/ui/state.js');

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  window.scrollTo = () => undefined;
  await import('../src/ui/ctxmenu'); // s'inscrit auprès de ctxProbe : les cibles du menu
  hold = await import('../src/ui/tvHold');
  ring = await import('../src/ui/holdRing');
  ({ REMOTE_SKIP } = await import('../src/remote/spatial'));
  stateMod = await import('../src/ui/state.js');
});

const key = (type: 'keydown' | 'keyup', k = 'Enter', init: KeyboardEventInit = {}) => new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...init });
const box = { left: 100, top: 100, right: 250, bottom: 325, width: 150, height: 225, x: 100, y: 100, toJSON: () => ({}) } as DOMRect;
const sandbox = (): HTMLElement => document.getElementById('test-zone') as HTMLElement;

function episode(): { main: HTMLButtonElement; click: ReturnType<typeof vi.fn>; menu: ReturnType<typeof vi.fn> } {
  (stateMod.state as any).model = { key: 'tv:1', id: 1, name: 'Série' };
  const li = document.createElement('li');
  li.className = 'ep';
  li.dataset.ep = '1:2';
  li.innerHTML = '<button class="ep-main" data-play>É2</button><button class="ep-upto">Vu jusqu’ici</button><button class="ep-seen"></button>' +
    '<button class="dl-pill dl-ep"></button><button class="ep-reveal">Révéler</button>';
  sandbox().appendChild(li);
  const main = li.querySelector('.ep-main') as HTMLButtonElement;
  const click = vi.fn();
  const menu = vi.fn((e: Event) => e.stopPropagation()); // le vrai menu (ctxmenu.ts) n'est pas le sujet ici
  main.addEventListener('click', click);
  main.addEventListener('contextmenu', menu);
  return { main, click, menu };
}

/** Vignette de titre (carte role=button) : activée par un gestionnaire de touche, pas par le navigateur. */
function tile(): { el: HTMLElement; keys: ReturnType<typeof vi.fn>; click: ReturnType<typeof vi.fn>; menu: ReturnType<typeof vi.fn> } {
  const el = document.createElement('div');
  el.className = 'card tile';
  el.setAttribute('role', 'button');
  el.tabIndex = 0;
  el.dataset.tile = 'movie:42';
  sandbox().appendChild(el);
  const keys = vi.fn();
  const click = vi.fn();
  const menu = vi.fn((e: Event) => e.stopPropagation());
  el.addEventListener('keydown', keys);
  el.addEventListener('click', click);
  el.addEventListener('contextmenu', menu);
  return { el, keys, click, menu };
}

/** Appui dispatché sur l'élément, comme une vraie touche (le test force `trusted`). */
function press(el: HTMLElement, init: KeyboardEventInit = {}): KeyboardEvent {
  const e = key('keydown', 'Enter', init);
  Object.defineProperty(e, 'target', { value: el });
  hold.onHoldDown(e, true);
  return e;
}

beforeEach(() => {
  vi.useFakeTimers();
  document.documentElement.dataset.device = 'tv';
  const zone = document.createElement('div');
  zone.id = 'test-zone';
  document.body.appendChild(zone);
});
afterEach(() => {
  hold.onHoldUp(key('keyup'));
  vi.useRealTimers();
  document.getElementById('test-zone')?.remove();
  delete document.documentElement.dataset.device;
});

describe('OK sur une carte d’épisode en mode TV', () => {
  it('appui court : rien au moment de l’appui, la lecture au relâcher', () => {
    const { main, click, menu } = episode();
    expect(press(main).defaultPrevented).toBe(true);
    expect(click).not.toHaveBeenCalled();
    hold.onHoldUp(key('keyup'));
    expect(click).toHaveBeenCalledTimes(1);
    expect(menu).not.toHaveBeenCalled();
  });

  it('appui long : le menu s’ouvre, les répétitions sont avalées, pas de lecture au relâcher', () => {
    const { main, click, menu } = episode();
    press(main);
    vi.advanceTimersByTime(500);
    expect(menu).toHaveBeenCalledTimes(1);
    const rep = key('keydown', 'Enter', { repeat: true });
    hold.onHoldDown(rep, true);
    expect(rep.defaultPrevented).toBe(true);
    hold.onHoldUp(key('keyup'));
    expect(click).not.toHaveBeenCalled();
  });

  it('hors TV, touche du téléphone (non réelle), combinaison ou élément sans menu : la touche suit son cours', () => {
    const { main } = episode();
    delete document.documentElement.dataset.device;
    expect(press(main).defaultPrevented).toBe(false);
    document.documentElement.dataset.device = 'tv';
    const phone = key('keydown');
    Object.defineProperty(phone, 'target', { value: main });
    hold.onHoldDown(phone);
    expect(phone.defaultPrevented).toBe(false);
    expect(press(main, { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(press(document.body).defaultPrevented).toBe(false);
    const plain = document.createElement('button');
    sandbox().appendChild(plain);
    expect(press(plain).defaultPrevented).toBe(false);
    hold.onHoldDown(key('keydown', 'ArrowDown'), true);
    hold.onHoldUp(key('keyup', 'ArrowDown'));
  });

  it('branché sur le document, en capture', () => {
    const { main, click } = episode();
    hold.startTvHold();
    hold.startTvHold(); // une seule fois
    main.dispatchEvent(key('keydown'));
    main.dispatchEvent(key('keyup'));
    expect(click).not.toHaveBeenCalled(); // touche dispatchée par un script : non réelle, laissée au navigateur
  });

  it('les petits boutons de la carte et les liens vers le web ne sont jamais atteints à la télécommande', () => {
    const { main } = episode();
    for (const cls of ['.ep-upto', '.ep-seen', '.dl-ep', '.ep-reveal']) expect(main.parentElement!.querySelector(cls)!.matches(REMOTE_SKIP)).toBe(true);
    expect(main.matches(REMOTE_SKIP)).toBe(false);
    const a = document.createElement('a');
    a.href = 'https://x.com/acteur';
    a.target = '_blank';
    expect(a.matches(REMOTE_SKIP)).toBe(true);
    const crumb = document.createElement('p');
    crumb.className = 'svc-eyebrow';
    crumb.innerHTML = '<a href="#/collections/services">Services de streaming</a>';
    expect(crumb.firstElementChild!.matches(REMOTE_SKIP)).toBe(true);
  });
});

describe('OK maintenu partout : vignettes de titre', () => {
  it('appui court : la touche est rejouée pour la page, qui ouvre la fiche (tileActions.ts clique la carte)', () => {
    const { el, keys, click, menu } = tile();
    expect(press(el).defaultPrevented).toBe(true);
    expect(keys).not.toHaveBeenCalled();
    hold.onHoldUp(key('keyup'));
    expect(keys).toHaveBeenCalledTimes(1);
    expect((keys.mock.calls[0]?.[0] as KeyboardEvent | undefined)?.key).toBe('Enter');
    expect(click).toHaveBeenCalledTimes(1); // un seul clic : pas de clic forcé en plus sur une carte role=button
    expect(menu).not.toHaveBeenCalled();
  });

  it('appui long : le menu de la vignette, sans coordonnées (placé à côté par ctxmenu.ts)', () => {
    const { el, keys, menu } = tile();
    press(el);
    vi.advanceTimersByTime(499);
    expect(menu).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(menu).toHaveBeenCalledTimes(1);
    const ev = menu.mock.calls[0]?.[0] as MouseEvent;
    expect(ev.clientX).toBe(0);
    expect(ev.clientY).toBe(0);
    hold.onHoldUp(key('keyup'));
    expect(keys).not.toHaveBeenCalled();
  });

  it('« Ma liste » triée à la main garde son propre OK maintenu (déplacer une affiche)', () => {
    const { el } = tile();
    sandbox().dataset.reorder = '1';
    expect(hold.holdable(el)).toBe(false);
    expect(press(el).defaultPrevented).toBe(false);
  });

  it('le focus qui part (fenêtre quittée) annule l’appui', () => {
    const { el, menu } = tile();
    hold.startTvHold();
    press(el);
    window.dispatchEvent(new Event('blur'));
    vi.advanceTimersByTime(600);
    expect(menu).not.toHaveBeenCalled();
  });
});

describe('contour qui se remplit pendant l’appui', () => {
  it('posé autour de l’élément pendant l’appui, retiré au relâcher', () => {
    const { el } = tile();
    el.getBoundingClientRect = () => box;
    press(el);
    vi.advanceTimersByTime(ring.RING_DELAY_MS);
    const svg = document.querySelector('svg.hold-ring') as SVGSVGElement;
    expect(svg).not.toBeNull();
    expect(svg.style.left).toBe('93px'); // 100 - écart 5 - moitié du trait 2
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    const bar = svg.querySelectorAll('rect')[1] as SVGRectElement;
    expect(bar.style.transition).toContain(`${500 - ring.RING_DELAY_MS}ms`); // plein au moment où le menu s'ouvre
    hold.onHoldUp(key('keyup'));
    expect(document.querySelector('svg.hold-ring')).toBeNull();
  });

  it('appui bref : aucun contour ne clignote', () => {
    const { el } = tile();
    el.getBoundingClientRect = () => box;
    press(el);
    expect(document.querySelector('svg.hold-ring')).toBeNull();
    vi.advanceTimersByTime(ring.RING_DELAY_MS - 50);
    expect(document.querySelector('svg.hold-ring')).toBeNull();
    hold.onHoldUp(key('keyup'));
    vi.advanceTimersByTime(600);
    expect(document.querySelector('svg.hold-ring')).toBeNull();
  });

  it('retiré quand le menu s’ouvre', () => {
    const { el } = tile();
    el.getBoundingClientRect = () => box;
    press(el);
    vi.advanceTimersByTime(500);
    expect(document.querySelector('svg.hold-ring')).toBeNull();
  });

  it('longueur d’un rectangle arrondi : périmètre droit sans arrondi, cercle quand l’arrondi est maximal', () => {
    expect(ring.roundRectLength(100, 50, 0)).toBe(300);
    expect(ring.roundRectLength(40, 40, 20)).toBeCloseTo(2 * Math.PI * 20);
    expect(ring.roundRectLength(40, 40, 99)).toBeCloseTo(2 * Math.PI * 20);
  });
});
