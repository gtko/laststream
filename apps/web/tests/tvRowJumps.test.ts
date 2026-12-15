/* Télécommande, voies rapides : Bas / Haut passe à la rangée voisine même quand un bloc d'accueil (.hb) en porte
 * plusieurs, une rangée sans carte s'arrête sur son bouton, et Droite avance d'affiche en affiche dans un jour de la
 * frise « Sorties de la semaine » (vidéos de gregoire, 2026-12-14). */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { spatialMove } from '../src/remote/spatial';

let tvNavMod: typeof import('../src/ui/tvNav');

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  window.scrollTo = () => undefined;
  tvNavMod = await import('../src/ui/tvNav');
});

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, rect?: [number, number, number, number]): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  n.className = cls;
  if (rect) n.getBoundingClientRect = () => DOMRect.fromRect({ x: rect[0], y: rect[1], width: rect[2], height: rect[3] });
  return n;
}

/** Rangée de cartes à la hauteur `y`. */
function cardRow(y: number, name: string, count = 4): { sec: HTMLElement; cards: HTMLElement[] } {
  const sec = el('section', 'row-section', [0, y, 1200, 240]);
  const row = el('div', 'row', [0, y, 1200, 240]);
  const cards: HTMLElement[] = [];
  for (let c = 0; c < count; c++) {
    const card = el('div', 'card tile', [c * 236, y, 220, 240]);
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.dataset.tile = name + c;
    row.append(card);
    cards.push(card);
  }
  sec.append(row);
  return { sec, cards };
}

function mount(...blocks: HTMLElement[]): void {
  const app = document.getElementById('app') as HTMLElement;
  const main = el('main', '');
  main.id = 'main';
  const rows = el('div', 'rows');
  rows.append(...blocks);
  main.append(rows);
  app.replaceChildren(main);
}

function hb(id: string, ...children: HTMLElement[]): HTMLElement {
  const b = el('div', 'hb');
  b.dataset.hb = id;
  b.append(...children);
  return b;
}

beforeEach(() => {
  document.documentElement.dataset.device = 'tv';
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
  tvNavMod.startTvNav(false);
});

afterEach(() => {
  tvNavMod.clearSiblingShift();
  delete document.documentElement.dataset.device;
  document.getElementById('app')?.replaceChildren();
  vi.restoreAllMocks();
});

describe('Bas / Haut : rangée voisine, jamais plusieurs d’un coup', () => {
  it('passe de rangée en rangée dans un bloc qui en porte plusieurs, entre par la bonne rangée', () => {
    const a = cardRow(0, 'a');
    const b = cardRow(300, 'b');
    const c = cardRow(600, 'c');
    const d = cardRow(900, 'd');
    mount(hb('ed', a.sec, b.sec), hb('col', c.sec, d.sec));
    a.cards[2]!.focus();
    expect(spatialMove('down')).toBe(true);
    expect(document.activeElement).toBe(b.cards[2]);
    expect(spatialMove('down')).toBe(true);
    expect(document.activeElement).toBe(c.cards[2]);
    expect(spatialMove('down')).toBe(true);
    expect(document.activeElement).toBe(d.cards[2]);
    expect(spatialMove('up')).toBe(true);
    expect(document.activeElement).toBe(c.cards[2]);
    expect(spatialMove('up')).toBe(true);
    expect(document.activeElement).toBe(b.cards[2]);
  });

  it('en montant, entre dans un bloc à plusieurs rangées par sa dernière', () => {
    const a = cardRow(0, 'a');
    const b = cardRow(300, 'b');
    const c = cardRow(600, 'c');
    mount(hb('ed', a.sec, b.sec), hb('lib', c.sec));
    c.cards[1]!.focus();
    expect(spatialMove('up')).toBe(true);
    expect(document.activeElement).toBe(b.cards[1]);
  });

  it('une rangée sans carte (encart, état vide) s’arrête sur son bouton le plus proche de la colonne, sur sa ligne d’entrée', () => {
    const a = cardRow(0, 'a');
    const empty = el('section', 'row-section', [0, 300, 1200, 200]);
    const row = el('div', 'row', [0, 300, 1200, 0]);
    const left = el('button', 'btn', [0, 320, 200, 44]);
    const right = el('button', 'btn', [700, 320, 200, 44]);
    const below = el('button', 'btn', [700, 420, 200, 44]);
    empty.append(row, left, right, below);
    const c = cardRow(600, 'c');
    mount(hb('ai', a.sec), hb('chan', empty), hb('lib', c.sec));
    a.cards[3]!.focus();
    expect(spatialMove('down')).toBe(true);
    expect(document.activeElement).toBe(right);
    c.cards[3]!.focus();
    expect(spatialMove('up')).toBe(true);
    expect(document.activeElement).toBe(below);
  });

  it('une rangée avec un seul bouton s’y arrête', () => {
    const a = cardRow(0, 'a');
    const one = el('section', 'row-section', [0, 300, 1200, 100]);
    const btn = el('a', 'btn', [0, 320, 200, 44]);
    btn.href = '#/x';
    one.append(btn);
    mount(hb('ai', a.sec), hb('pick', one));
    a.cards[0]!.focus();
    expect(spatialMove('down')).toBe(true);
    expect(document.activeElement).toBe(btn);
  });
});

describe('Frise « Sorties de la semaine » : Droite avance d’affiche en affiche', () => {
  it('parcourt les affiches d’un jour avant de passer au jour suivant, et revient à gauche', () => {
    const sec = el('section', 'row-section', [0, 0, 1600, 300]);
    const track = el('ol', 'wk-track', [0, 0, 1600, 300]);
    const cards: HTMLElement[] = [];
    let x = 0;
    for (let d = 0; d < 2; d++) {
      const day = el('li', 'wk-day', [x, 0, 700, 300]);
      for (let i = 0; i < 3; i++) {
        const card = el('button', 'wk-card', [x, 20, 160, 240]);
        x += 176;
        day.append(card);
        cards.push(card);
      }
      x += 60;
      track.append(day);
    }
    sec.append(track);
    mount(hb('wk', sec));
    cards[0]!.focus();
    for (let i = 1; i < cards.length; i++) {
      expect(spatialMove('right')).toBe(true);
      expect(cards.indexOf(document.activeElement as HTMLElement), "pas " + i).toBe(i);
    }
    expect(spatialMove('left')).toBe(true);
    expect(cards.indexOf(document.activeElement as HTMLElement)).toBe(4);
    cards[3]!.focus();
    expect(spatialMove('left')).toBe(true);
    expect(cards.indexOf(document.activeElement as HTMLElement)).toBe(2);
  });
});
