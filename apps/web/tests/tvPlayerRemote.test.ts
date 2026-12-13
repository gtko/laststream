// Télécommande du lecteur TV en direct : interface masquée → zapping ou retour de l'interface sans activer le bouton
// focalisé ; interface visible → flèches entre les boutons du lecteur (navigation spatiale simulée).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const moves: string[] = [];
vi.mock('../src/remote/spatial', () => ({ spatialMove: (d: string) => { moves.push(d); return true; } }));

import { focusPlayerMain, isTvUi, isVolumeEditing, playerRemoteKey } from '../src/ui/tvPlayerRemote';

let root: HTMLElement;
const zaps: number[] = [];
const zap = (d: number) => { zaps.push(d); };
const press = (key: string, hidden: boolean, mods: KeyboardEventInit = {}) => playerRemoteKey(root, new KeyboardEvent('keydown', { key, ...mods }), hidden, zap);
const btn = (sel: string) => root.querySelector(sel) as HTMLElement;

beforeEach(() => {
  document.body.innerHTML = '<div id="player"><div class="player-top"><button data-pclose>x</button><button data-pinfo>i</button></div>' +
    '<button data-pplay>p</button><input type="range" data-pvol></div><button id="outside">o</button>';
  root = document.getElementById('player')!;
  // jsdom ne fait pas de mise en page : tout élément affiché a une boîte.
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.closest('[hidden]') ? [] : [{}]) as unknown as DOMRectList;
  });
  moves.length = 0;
  zaps.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
  delete document.documentElement.dataset.device;
});

describe('isTvUi', () => {
  it('suit <html data-device="tv">', () => {
    expect(isTvUi()).toBe(false);
    document.documentElement.dataset.device = 'tv';
    expect(isTvUi()).toBe(true);
  });
});

describe('focusPlayerMain', () => {
  it('donne le focus à lecture / pause, sinon à la croix quand lecture est masqué ; rien sans lecteur', () => {
    focusPlayerMain(root);
    expect(document.activeElement).toBe(btn('[data-pplay]'));
    btn('[data-pplay]').hidden = true;
    btn('[data-pinfo]').focus();
    focusPlayerMain(root);
    expect(document.activeElement).toBe(btn('[data-pclose]'));
    expect(() => focusPlayerMain(null)).not.toThrow();
  });
});

describe('playerRemoteKey', () => {
  it('interface masquée : haut / bas zappent, Chaîne + / − aussi', () => {
    expect(press('ArrowUp', true)).toBe(true);
    expect(press('ArrowDown', true)).toBe(true);
    expect(press('ChannelDown', false)).toBe(true);
    expect(zaps).toEqual([-1, 1, 1]);
    expect(moves).toEqual([]);
  });

  it('interface masquée : OK fait seulement revenir l’interface, le bouton focalisé n’est pas activé', () => {
    const close = btn('[data-pclose]');
    const click = vi.fn();
    close.addEventListener('click', click);
    close.focus();
    expect(press('Enter', true)).toBe(true);
    expect(click).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(close); // le focus reste où il était
  });

  it('interface masquée, focus hors du lecteur : OK ou gauche le remet sur lecture / pause', () => {
    (document.getElementById('outside') as HTMLElement).focus();
    expect(press('ArrowLeft', true)).toBe(true);
    expect(document.activeElement).toBe(btn('[data-pplay]'));
  });

  it('interface visible : les flèches se déplacent entre les boutons', () => {
    btn('[data-pplay]').focus();
    expect(press('ArrowUp', false)).toBe(true);
    expect(press('ArrowRight', false)).toBe(true);
    expect(moves).toEqual(['up', 'right']);
    expect(zaps).toEqual([]);
  });

  it('interface visible, focus perdu : la première flèche le redonne à lecture / pause sans bouger', () => {
    (document.getElementById('outside') as HTMLElement).focus();
    expect(press('ArrowDown', false)).toBe(true);
    expect(document.activeElement).toBe(btn('[data-pplay]'));
    expect(moves).toEqual([]);
  });

  it('le curseur du volume se traverse aux flèches : gauche / droite partent au voisin sans régler le son', () => {
    btn('[data-pvol]').focus();
    expect(press('ArrowLeft', false)).toBe(true);
    expect(press('ArrowRight', false)).toBe(true);
    expect(press('ArrowUp', false)).toBe(true);
    expect(moves).toEqual(['left', 'right', 'up']);
  });

  it('OK sur le volume passe en réglage (← → au curseur), OK ou Retour valident, haut / bas valident et sortent', () => {
    const vol = btn('[data-pvol]');
    vol.focus();
    expect(press('Enter', false)).toBe(true);
    expect(isVolumeEditing(vol)).toBe(true);
    expect(press('ArrowLeft', false)).toBe(false);
    expect(press('ArrowRight', false)).toBe(false);
    expect(press('Enter', false)).toBe(true);
    expect(isVolumeEditing(vol)).toBe(false);
    expect(press('ArrowLeft', false)).toBe(true);
    press('Enter', false);
    expect(press('Escape', false)).toBe(true);
    expect(isVolumeEditing(vol)).toBe(false);
    press('Enter', false);
    expect(press('ArrowDown', false)).toBe(true);
    expect(isVolumeEditing(vol)).toBe(false);
    expect(moves).toEqual(['left', 'down']);
  });

  it('interface masquée : OK sur le volume fait seulement revenir l’interface', () => {
    const vol = btn('[data-pvol]');
    vol.focus();
    expect(press('Enter', true)).toBe(true);
    expect(isVolumeEditing(vol)).toBe(false);
  });

  it('OK interface visible, Échap, raccourcis, combinaisons et lecteur absent : laissés au lecteur', () => {
    expect(press('Enter', false)).toBeNull();
    expect(press('Escape', true)).toBeNull();
    expect(press('i', false)).toBeNull();
    expect(press('ArrowUp', true, { ctrlKey: true })).toBeNull();
    expect(playerRemoteKey(null, new KeyboardEvent('keydown', { key: 'ArrowUp' }), true, zap)).toBeNull();
    expect(zaps).toEqual([]);
  });
});
