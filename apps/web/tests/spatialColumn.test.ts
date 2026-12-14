// @vitest-environment jsdom
// Haut / bas en mode TV : on entre dans la rangée voisine par l'élément le plus proche de la colonne, pas par un indice
// retenu (les tuiles de largeurs différentes faisaient dériver le focus de côté).
import { describe, expect, it } from 'vitest';
import { nearestToColumn } from '../src/remote/spatial';

function tile(left: number, width: number): HTMLElement {
  const el = document.createElement('button');
  el.getBoundingClientRect = () => ({ left, width, right: left + width, top: 0, bottom: 100, height: 100, x: left, y: 0, toJSON: () => ({}) });
  return el;
}

describe('nearestToColumn', () => {
  it('prend la tuile dont le centre est le plus proche de la colonne', () => {
    const items = [tile(0, 400), tile(420, 400), tile(840, 400)];
    expect(nearestToColumn(items, 650)).toBe(items[1]);
    expect(nearestToColumn(items, 30)).toBe(items[0]);
    expect(nearestToColumn(items, 5000)).toBe(items[2]);
  });

  it('rangée vide : rien', () => {
    expect(nearestToColumn([], 100)).toBeNull();
  });
});
