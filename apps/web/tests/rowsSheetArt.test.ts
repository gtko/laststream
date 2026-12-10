import { afterEach, describe, expect, it, vi } from 'vitest';

const tmdb = vi.hoisted(() => vi.fn());
vi.mock('../src/data/lt', () => ({ tmdb }));

import { keepRowState } from '../src/ui/rows';
import { openSheet } from '../src/ui/sheet';
import { cachedArt, resetArt, resolveArt } from '../src/ui/socialArt';
import { state } from '../src/ui/state.js';

afterEach(() => { document.body.innerHTML = ''; });

describe('rangées horizontales', () => {
  it('keepRowState garde le défilement et rend le focus à la même carte', () => {
    const slot = document.createElement('div');
    slot.innerHTML = '<div class="row"><button data-k="a">A</button><button data-k="b">B</button></div>';
    document.body.append(slot);
    (slot.querySelector('[data-k="b"]') as HTMLElement).focus();
    keepRowState(slot, () => { slot.innerHTML = '<div class="row"><button data-k="b">B</button><button data-k="c">C</button></div>'; }, 'data-k');
    expect((document.activeElement as HTMLElement).dataset.k).toBe('b');
  });

  it('glisser une rangée à la souris puis cliquer une flèche', async () => {
    document.body.innerHTML = '<div class="row-wrap"><div class="row"></div><button class="row-arrow next">›</button></div>';
    const row = document.querySelector('.row') as HTMLElement;
    Object.defineProperty(row, 'scrollWidth', { value: 1000 });
    Object.defineProperty(row, 'clientWidth', { value: 300 });
    row.scrollBy = vi.fn();
    row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', button: 0, clientX: 100 }));
    expect((state as unknown as { dragRow: unknown }).dragRow).not.toBeNull();
    document.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', clientX: 50 }));
    expect(row.classList.contains('is-dragging')).toBe(true);
    document.dispatchEvent(new PointerEvent('pointerup'));
    expect((state as unknown as { dragRow: unknown }).dragRow).toBeNull();
    await new Promise((r) => setTimeout(r, 0));
    (document.querySelector('.row-arrow') as HTMLElement).click();
    expect(row.scrollBy).toHaveBeenCalled();
  });
});

describe('feuille de dialogue', () => {
  it('piège Tab, Échap ferme et rend le focus au déclencheur', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    const onClose = vi.fn();
    const sheet = openSheet({ title: 'Titre', html: '<button id="a">A</button><button id="b" data-sheet-close>B</button>', opener, onClose });
    const a = sheet.el.querySelector('#a') as HTMLElement;
    const b = sheet.el.querySelector('#b') as HTMLElement;
    b.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(a);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(b);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(sheet.closed).toBe(true);
    expect(onClose).toHaveBeenCalled();
    expect(document.activeElement).toBe(opener);
  });

  it('sans élément focalisable, Tab garde le focus sur la feuille ; une nouvelle feuille ferme l’ancienne', () => {
    const first = openSheet({ title: 'Vide', html: '' });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(first.el);
    const second = openSheet({ title: 'Autre', html: '<button data-sheet-close>Fermer</button>' });
    expect(first.closed).toBe(true);
    (second.el.querySelector('[data-sheet-close]') as HTMLElement).click();
    expect(second.closed).toBe(true);
  });
});

describe('images des cartes du chat', () => {
  it('relit le cache local au premier accès', async () => {
    resetArt();
    localStorage.setItem('laststream.socialArt.v1', JSON.stringify({ 'movie:7': { poster: '/p.jpg', backdrop: 'pas-un-chemin' }, 'tv:8': 'cassé' }));
    expect(cachedArt('movie', 7)).toEqual({ poster: '/p.jpg', backdrop: '' });
    tmdb.mockResolvedValueOnce({ poster_path: '/q.jpg' });
    expect(await resolveArt('series', 9)).toEqual({ poster: '/q.jpg', backdrop: '' });
    resetArt();
  });
});
