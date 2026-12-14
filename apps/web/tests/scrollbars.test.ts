// @vitest-environment jsdom
/* Barre révélée pendant le défilement (ui/scrollbars.ts) : classe posée une fois, jamais sur la page en mode TV. */
import { describe, expect, it } from 'vitest';
import { marksScrolling } from '../src/ui/scrollbars';

describe('scrollbars', () => {
  it('pose la classe une seule fois par défilement', () => {
    const box = document.createElement('div');
    document.body.append(box);
    let changes = 0;
    new MutationObserver((m) => { changes += m.length; }).observe(box, { attributes: true });
    box.dispatchEvent(new Event('scroll'));
    box.dispatchEvent(new Event('scroll'));
    expect(box.classList.contains('is-scrolling')).toBe(true);
    return Promise.resolve().then(() => expect(changes).toBe(1));
  });

  it('jamais sur la racine en mode TV (recalcul de toute la page à chaque image)', () => {
    const root = document.documentElement;
    expect(marksScrolling(root)).toBe(true);
    root.dataset.device = 'tv';
    expect(marksScrolling(root)).toBe(false);
    document.dispatchEvent(new Event('scroll'));
    expect(root.classList.contains('is-scrolling')).toBe(false);
    expect(marksScrolling(document.body)).toBe(true);
    delete root.dataset.device;
  });
});
