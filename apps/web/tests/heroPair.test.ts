import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAIR_SCALE, heroPair } from '../src/ui/heroPair';

const place = (el: Element, o: { left: number; top: number; width: number; height: number }) => {
  Object.defineProperty(el, 'offsetLeft', { configurable: true, value: o.left });
  Object.defineProperty(el, 'offsetTop', { configurable: true, value: o.top });
  Object.defineProperty(el, 'offsetWidth', { configurable: true, value: o.width });
  Object.defineProperty(el, 'offsetHeight', { configurable: true, value: o.height });
};

const CONTENT = '<h1 class="hero-title">T</h1><div class="hero-actions"><button class="btn btn-primary">Lecture</button></div>';

function layout(slide: Element) {
  place(slide.querySelector('.hero-content')!, { left: 900, top: 200, width: 400, height: 400 });
  place(slide.querySelector('.hero-title')!, { left: -836, top: 230, width: 700, height: 170 });
  place(slide.querySelector('.btn-primary')!, { left: 40, top: 300, width: 180, height: 48 });
}

function mount(rtl = false) {
  const slide = document.createElement('div');
  slide.innerHTML = '<div class="hero-content">' + CONTENT + '</div>';
  document.body.appendChild(slide);
  if (rtl) slide.querySelector<HTMLElement>('.hero-content')!.style.direction = 'rtl';
  layout(slide);
  return slide;
}

const offset = (slide: Element, name: string) => slide.querySelector<HTMLElement>('.btn-primary')!.style.getPropertyValue(name);

describe('accueil : Lecture aligné sur le logo réduit pendant la bande-annonce', () => {
  beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }));
  afterEach(() => { document.body.innerHTML = ''; vi.unstubAllGlobals(); });

  it('bord droit du bloc, milieu du bouton au milieu du logo réduit, retiré à l’arrêt', () => {
    const slide = mount();
    const stop = heroPair(slide);
    expect(offset(slide, '--f-bx')).toBe('180px');
    expect(offset(slide, '--f-by')).toBe(400 - (170 * PAIR_SCALE) / 2 - 324 + 'px');
    stop();
    expect(offset(slide, '--f-bx')).toBe('');
    expect(offset(slide, '--f-by')).toBe('');
  });

  it('langue de droite à gauche : bord gauche du bloc', () => {
    const slide = mount(true);
    heroPair(slide);
    expect(offset(slide, '--f-bx')).toBe('-40px');
  });

  it('diapositive rafraîchie : le nouveau bouton est placé', async () => {
    const slide = mount();
    heroPair(slide);
    slide.querySelector('.hero-content')!.innerHTML = CONTENT;
    layout(slide);
    await Promise.resolve();
    expect(offset(slide, '--f-bx')).toBe('180px');
  });
});
