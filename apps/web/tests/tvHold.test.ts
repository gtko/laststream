// « OK maintenu » en mode TV : appui court = lecture de l'épisode, appui long = menu de l'épisode.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onHoldDown, onHoldUp, startTvHold } from '../src/ui/tvHold';
import { REMOTE_SKIP } from '../src/remote/spatial';

const key = (type: 'keydown' | 'keyup', k = 'Enter', init: KeyboardEventInit = {}) => new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...init });

function episode(): { main: HTMLButtonElement; click: ReturnType<typeof vi.fn>; menu: ReturnType<typeof vi.fn> } {
  const li = document.createElement('li');
  li.className = 'ep';
  li.dataset.ep = '1:2';
  li.innerHTML = '<button class="ep-main" data-play>É2</button><button class="ep-upto">Vu jusqu’ici</button><button class="ep-seen"></button>' +
    '<button class="dl-pill dl-ep"></button><button class="ep-reveal">Révéler</button>';
  document.body.appendChild(li);
  const main = li.querySelector('.ep-main') as HTMLButtonElement;
  const click = vi.fn();
  const menu = vi.fn();
  main.addEventListener('click', click);
  main.addEventListener('contextmenu', menu);
  return { main, click, menu };
}

/** Appui dispatché sur la carte, comme une vraie touche (le test force `trusted`). */
function press(main: HTMLElement, init: KeyboardEventInit = {}): KeyboardEvent {
  const e = key('keydown', 'Enter', init);
  Object.defineProperty(e, 'target', { value: main });
  onHoldDown(e, true);
  return e;
}

beforeEach(() => { vi.useFakeTimers(); document.documentElement.dataset.device = 'tv'; });
afterEach(() => {
  onHoldUp(key('keyup'));
  vi.useRealTimers();
  document.body.replaceChildren();
  delete document.documentElement.dataset.device;
});

describe('OK sur une carte d’épisode en mode TV', () => {
  it('appui court : rien au moment de l’appui, la lecture au relâcher', () => {
    const { main, click, menu } = episode();
    expect(press(main).defaultPrevented).toBe(true);
    expect(click).not.toHaveBeenCalled();
    onHoldUp(key('keyup'));
    expect(click).toHaveBeenCalledTimes(1);
    expect(menu).not.toHaveBeenCalled();
  });

  it('appui long : le menu s’ouvre, les répétitions sont avalées, pas de lecture au relâcher', () => {
    const { main, click, menu } = episode();
    press(main);
    vi.advanceTimersByTime(500);
    expect(menu).toHaveBeenCalledTimes(1);
    const rep = key('keydown', 'Enter', { repeat: true });
    onHoldDown(rep, true);
    expect(rep.defaultPrevented).toBe(true);
    onHoldUp(key('keyup'));
    expect(click).not.toHaveBeenCalled();
  });

  it('hors TV, touche du téléphone (non réelle), combinaison ou autre élément : la touche suit son cours', () => {
    const { main } = episode();
    delete document.documentElement.dataset.device;
    expect(press(main).defaultPrevented).toBe(false);
    document.documentElement.dataset.device = 'tv';
    const phone = key('keydown');
    Object.defineProperty(phone, 'target', { value: main });
    onHoldDown(phone);
    expect(phone.defaultPrevented).toBe(false);
    expect(press(main, { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(press(document.body).defaultPrevented).toBe(false);
    onHoldDown(key('keydown', 'ArrowDown'), true);
    onHoldUp(key('keyup', 'ArrowDown'));
  });

  it('branché sur le document, en capture', () => {
    const { main, click } = episode();
    startTvHold();
    startTvHold(); // une seule fois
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
