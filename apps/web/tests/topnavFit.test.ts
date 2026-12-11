// Barre du haut qui s'adapte à la largeur réelle : les liens qui ne tiennent pas passent dans « Explorer ».
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fitTopbar, foldCount } from '../src/ui/topnavFit';

describe('foldCount', () => {
  it('ne replie rien sans dépassement', () => {
    expect(foldCount([60, 50, 80], 20, 0)).toBe(0);
  });
  it('replie depuis la fin jusqu’à regagner la place', () => {
    expect(foldCount([60, 50, 80], 20, 90)).toBe(1); // 80 + 20 = 100 ≥ 90
    expect(foldCount([60, 50, 80], 20, 101)).toBe(2);
  });
  it('ne replie jamais plus que les liens présents', () => {
    expect(foldCount([60, 50], 20, 5000)).toBe(2);
  });
});

/** Barre factice : chaque lien mesure 100 px, écart 20 px ; le menu a `room` pixels et contient les liens + Explorer (80 px). */
function mountBar(room: number): HTMLElement {
  document.body.innerHTML = '<header class="topbar"><nav class="nav">' +
    ['series', 'films', 'tv'].map((id) => '<a class="nav-wide" data-nav-id="' + id + '">' + id + '</a>').join('') +
    '<div class="nav-drop"><ul class="nav-pop-list nav-pop-compact" hidden>' +
    ['series', 'films', 'tv'].map((id) => '<li data-nav-id="' + id + '" hidden><a>' + id + '</a></li>').join('') +
    '</ul></div></nav></header>';
  const nav = document.querySelector('.nav') as HTMLElement;
  const rect = (left: number, width: number) => ({ left, right: left + width, width, top: 0, bottom: 40, height: 40, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this === nav) return rect(0, room);
    if (this.matches('.nav-wide')) return rect(0, 100);
    const shown = nav.querySelectorAll('.nav-wide:not(.is-folded)').length;
    return rect(shown * 120, 80); // Explorer, après les liens visibles
  });
  const style = window.getComputedStyle;
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => {
    const s = style(el);
    return el === nav ? ({ ...s, columnGap: '20px', display: 'flex' } as CSSStyleDeclaration) : s;
  });
  return document.querySelector('.topbar') as HTMLElement;
}

const folded = () => Array.from(document.querySelectorAll<HTMLElement>('.is-folded'), (a) => a.dataset.navId);
const inExplore = () => Array.from(document.querySelectorAll<HTMLElement>('.nav-pop-compact li:not([hidden])'), (li) => li.dataset.navId);

describe('fitTopbar', () => {
  afterEach(() => vi.restoreAllMocks());

  it('tout tient : aucun lien replié, la liste rapide d’Explorer reste cachée', () => {
    const bar = mountBar(1000);
    fitTopbar(bar);
    expect(folded()).toEqual([]);
    expect((document.querySelector('.nav-pop-compact') as HTMLElement).hidden).toBe(true);
  });

  it('manque de place : les derniers liens passent dans Explorer, dans l’ordre', () => {
    const bar = mountBar(330); // 3 × 120 + 80 = 440 → 110 px de trop
    fitTopbar(bar);
    expect(folded()).toEqual(['tv']);
    expect(inExplore()).toEqual(['tv']);
    expect((document.querySelector('.nav-pop-compact') as HTMLElement).hidden).toBe(false);
  });

  it('la place revient : les liens réapparaissent', () => {
    const bar = mountBar(100);
    fitTopbar(bar);
    expect(folded()).toEqual(['series', 'films', 'tv']);
    expect(bar.classList.contains('nav-tight')).toBe(false); // Explorer seul (80 px) tient dans 100 px
    vi.restoreAllMocks();
    mountBar(2000);
    const again = document.querySelector('.topbar') as HTMLElement;
    fitTopbar(again);
    expect(folded()).toEqual([]);
  });

  it('même Explorer seul ne tient pas : « Ce soir ? » perd son libellé', () => {
    const bar = mountBar(40);
    fitTopbar(bar);
    expect(bar.classList.contains('nav-tight')).toBe(true);
  });
});
