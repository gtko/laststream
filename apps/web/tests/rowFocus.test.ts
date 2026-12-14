// @vitest-environment jsdom
/* Carte choisie au clavier dans une rangée (ui/rowFocus.ts) : classes à la place des sélecteurs :has, qui faisaient
   recalculer le style de toute la page à chaque pas de télécommande. */
import { beforeEach, describe, expect, it } from 'vitest';
import { markFocus, pushes, rowChildOf } from '../src/ui/rowFocus';

const html = '<div class="row"><a class="card" id="a"></a><a class="card" id="b"></a><a class="card" id="c"></a></div>' +
  '<div class="row"><div class="wrap" id="w"><a class="card" id="d"></a></div><div class="wrap"></div></div>' +
  '<div class="ch-row"><button id="e"></button></div><button id="out"></button>';
const $ = (id: string) => document.getElementById(id)!;
const rows = (): Element[] => Array.from(document.querySelectorAll('.row, .ch-row'));
const row = (i: number): Element => rows()[i]!;
// jsdom ne connaît pas :focus-visible : on fait comme si le focus venait du clavier.
const proto = Element.prototype.matches;
const fake = (visible: boolean) => function (this: Element, sel: string): boolean { return sel === ':focus-visible' ? visible : proto.call(this, sel); } as typeof proto;

beforeEach(() => {
  document.body.innerHTML = html;
  Element.prototype.matches = fake(true);
});

describe('rowFocus', () => {
  it('marque la carte et écarte ses voisines', () => {
    markFocus($('b'));
    expect($('b').classList.contains('is-kf')).toBe(true);
    expect(row(0).className).toBe('row kf-push');
  });

  it('dernière carte : la rangée le sait', () => {
    markFocus($('c'));
    expect(row(0).classList.contains('kf-last')).toBe(true);
  });

  it('carte enveloppée : l’enveloppe est marquée', () => {
    markFocus($('d'));
    expect($('w').classList.contains('is-kf')).toBe(true);
    expect(row(1).classList.contains('kf-push')).toBe(true);
  });

  it('rangée sans écartement : seulement passer devant', () => {
    markFocus($('e'));
    expect($('e').classList.contains('is-kf')).toBe(true);
    expect(row(2).classList.contains('kf-push')).toBe(false);
    expect(pushes($('e'), $('e'), row(2))).toBe(false);
  });

  it('un seul marquage à la fois, rien hors rangée', () => {
    markFocus($('a'));
    markFocus($('out'));
    expect(document.querySelectorAll('.is-kf, .kf-push')).toHaveLength(0);
    expect(rowChildOf($('out'))).toBeNull();
  });

  it('focus à la souris : aucune marque', () => {
    Element.prototype.matches = fake(false);
    markFocus($('a'));
    expect(document.querySelectorAll('.is-kf')).toHaveLength(0);
  });

  it('suit le focus et l’efface quand il quitte la page', () => {
    $('a').tabIndex = 0;
    $('a').dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect($('a').classList.contains('is-kf')).toBe(true);
    document.dispatchEvent(new FocusEvent('focusout', { relatedTarget: null }));
    expect($('a').classList.contains('is-kf')).toBe(false);
  });
});
