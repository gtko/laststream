// Masquage unique des surcouches du lecteur après UI_IDLE_MS d'inactivité (LAST-1613) : minuterie, réveil, exceptions.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MiniState } from '../src/player/mini';
import { requestWake, UI_IDLE_MS } from '../src/player/idle';
import { createPlayerUI } from '../src/player/ui';

type UI = ReturnType<typeof createPlayerUI>;
let ui: UI;
const root = () => document.querySelector('.lp') as HTMLElement;
const visible = () => root().classList.contains('is-ui');
const play = (paused: boolean) => ui.update({ paused, time: 10, duration: 100, buffered: [], volume: 1, muted: false } as never);
const sec = (n: number) => vi.advanceTimersByTime(n * 1000);

function mount(): UI {
  const storage = new Map<string, string>();
  const miniState = new MiniState({ getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => { storage.set(k, v); } });
  return createPlayerUI({ miniState, action: () => undefined, miniLayout: () => undefined, panelOpened: () => undefined, panelClosed: () => undefined, thumb: () => undefined, thumbCancel: () => undefined } as never);
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="app"></div>';
  ui = mount();
  ui.show();
  ui.setPhase('ready');
  play(false);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.innerHTML = ''; });

describe('masquage après 10 s', () => {
  it('le délai est de 10 s', () => { expect(UI_IDLE_MS).toBe(10_000); });

  it('masque tout juste après 10 s sans mouvement, pas avant', () => {
    expect(visible()).toBe(true);
    vi.advanceTimersByTime(UI_IDLE_MS - 1);
    expect(visible()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(visible()).toBe(false);
  });

  it('un mouvement réaffiche puis relance les 10 s', () => {
    vi.advanceTimersByTime(UI_IDLE_MS);
    expect(visible()).toBe(false);
    root().dispatchEvent(new Event('mousemove'));
    expect(visible()).toBe(true);
    sec(9);
    root().dispatchEvent(new Event('mousemove'));
    sec(9);
    expect(visible()).toBe(true);
    sec(1);
    expect(visible()).toBe(false);
  });

  it('un toucher et un événement important réaffichent', () => {
    vi.advanceTimersByTime(UI_IDLE_MS);
    root().dispatchEvent(new Event('touchstart'));
    expect(visible()).toBe(true);
    vi.advanceTimersByTime(UI_IDLE_MS);
    expect(visible()).toBe(false);
    requestWake(root().querySelector('.lp-watchchip'));
    expect(visible()).toBe(true);
  });
});

describe('exceptions', () => {
  it('la reprise après une pause relance les 10 s', () => {
    play(true);
    vi.advanceTimersByTime(UI_IDLE_MS * 3);
    expect(visible()).toBe(true);
    play(false);
    expect(visible()).toBe(true);
    vi.advanceTimersByTime(UI_IDLE_MS - 1);
    expect(visible()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(visible()).toBe(false);
  });

  it('rien n\'est masqué en pause', () => {
    play(true);
    vi.advanceTimersByTime(UI_IDLE_MS * 3);
    expect(visible()).toBe(true);
  });

  it('rien n\'est masqué pendant une saisie dans le chat', () => {
    const input = document.createElement('input');
    input.name = 'text';
    root().appendChild(input);
    input.focus();
    root().dispatchEvent(new Event('mousemove'));
    vi.advanceTimersByTime(UI_IDLE_MS * 2);
    expect(visible()).toBe(true);
    input.blur();
    vi.advanceTimersByTime(UI_IDLE_MS);
    expect(visible()).toBe(false);
  });

  it('rien n\'est masqué tant que la souris survole une surcouche', () => {
    const chip = root().querySelector('.lp-watchchip') as HTMLElement;
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const spy = vi.spyOn(root(), 'querySelector').mockImplementation(((sel: string) => (sel.endsWith(':hover') ? chip : Element.prototype.querySelector.call(root(), sel))) as never);
    vi.advanceTimersByTime(UI_IDLE_MS * 2);
    expect(visible()).toBe(true);
    spy.mockRestore();
    vi.advanceTimersByTime(UI_IDLE_MS);
    expect(visible()).toBe(false);
  });

  it('écran tactile : un :hover collé ne retient pas les surcouches', () => {
    const chip = root().querySelector('.lp-watchchip') as HTMLElement;
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.spyOn(root(), 'querySelector').mockImplementation(((sel: string) => (sel.endsWith(':hover') ? chip : Element.prototype.querySelector.call(root(), sel))) as never);
    vi.advanceTimersByTime(UI_IDLE_MS);
    expect(visible()).toBe(false);
  });

  it('le focus clavier dans une surcouche retient, un focus laissé par un clic souris non', () => {
    const btn = root().querySelector('.lp-bottom [data-role="play"]') as HTMLElement;
    btn.focus();
    const spy = vi.spyOn(btn, 'matches').mockImplementation(((sel: string) => sel === ':focus-visible') as never);
    vi.advanceTimersByTime(UI_IDLE_MS * 2);
    expect(visible()).toBe(true);
    spy.mockImplementation((() => false) as never);
    vi.advanceTimersByTime(UI_IDLE_MS);
    expect(visible()).toBe(false);
  });

  it('une nouvelle puce « regarde aussi » réaffiche les surcouches', () => {
    vi.advanceTimersByTime(UI_IDLE_MS);
    expect(visible()).toBe(false);
    ui.setFriendChip({ initial: 'O', color: '#fff', name: 'Olivier', pos: 71 } as never);
    expect(visible()).toBe(true);
  });
});

describe('CSS', () => {
  it('la pastille de salon vit dans la barre d’icônes du haut : plus de bandeau flottant en haut à gauche', () => {
    const css = readFileSync('src/styles/partylobby.css', 'utf8');
    expect(css).toMatch(/\.ps-band \{ position: relative;/);
    expect(css).not.toMatch(/\.ps-band \{[^}]*position: (absolute|fixed)/);
    expect(css).not.toMatch(/\.ps-band \{[^}]*left: 20px/);
  });
});

describe('mode TV (télécommande)', () => {
  afterEach(() => { delete document.documentElement.dataset.device; });

  it('un bouton sélectionné à la télécommande ne retient pas les commandes, et la sélection le quitte au masquage', () => {
    document.documentElement.dataset.device = 'tv';
    const btn = root().querySelector('.lp-bottom [data-role="play"]') as HTMLElement;
    btn.focus();
    vi.spyOn(btn, 'matches').mockImplementation(function (this: Element, sel: string) { return sel === ':focus-visible' || Element.prototype.matches.call(this, sel); });
    ui.wake();
    vi.advanceTimersByTime(UI_IDLE_MS);
    expect(visible()).toBe(false);
    expect(document.activeElement).not.toBe(btn);
  });

  it('hideControls masque tout de suite', () => {
    ui.wake();
    ui.hideControls();
    expect(visible()).toBe(false);
  });
});
