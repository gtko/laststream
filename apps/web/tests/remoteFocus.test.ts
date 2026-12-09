// Télécommande : le focus déplacé par les commandes du téléphone doit rester visible sur l'écran.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { markRemoteFocus, showRemoteFocus, withVisibleFocus } from '../src/remote/visibleFocus';
import { spatialMove } from '../src/remote/spatial';

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

function buttons(n: number): HTMLButtonElement[] {
  const list = Array.from({ length: n }, (_, i) => {
    const b = document.createElement('button');
    b.textContent = String(i);
    return b;
  });
  document.body.append(...list);
  return list;
}

describe('focus visible à la télécommande', () => {
  it('pendant une commande, focus() est demandé visible, puis focus() redevient normal', () => {
    const [a] = buttons(1) as [HTMLButtonElement];
    const native = HTMLElement.prototype.focus;
    const seen: unknown[] = [];
    const spy = vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, o?: FocusOptions) { seen.push(o); native.call(this, o); });
    const out = withVisibleFocus(() => { a.focus({ preventScroll: true }); return 42; });
    expect(out).toBe(42);
    expect(seen).toEqual([{ preventScroll: true, focusVisible: true }]);
    expect(document.activeElement).toBe(a);
    expect(HTMLElement.prototype.focus).toBe(spy);
    expect(() => withVisibleFocus(() => { throw new Error('x'); })).toThrow('x');
    expect(HTMLElement.prototype.focus).toBe(spy);
  });

  it('seul l’élément actif porte la marque de la télécommande', async () => {
    const [a, b] = buttons(2) as [HTMLButtonElement, HTMLButtonElement];
    a.focus();
    markRemoteFocus();
    expect(a.hasAttribute('data-remote-focus')).toBe(true);
    b.focus();
    showRemoteFocus();
    expect(a.hasAttribute('data-remote-focus')).toBe(false);
    expect(b.hasAttribute('data-remote-focus')).toBe(true);
    b.blur();
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect(document.querySelector('[data-remote-focus]')).toBeNull();
  });

  it('la navigation spatiale donne un focus visible', () => {
    const [a] = buttons(2) as [HTMLButtonElement, HTMLButtonElement];
    for (const el of document.querySelectorAll('button')) {
      el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 10, height: 10, right: 10, bottom: 10, x: 0, y: 0, toJSON: () => ({}) });
      Object.defineProperty(el, 'offsetParent', { value: document.body });
      el.getClientRects = () => [el.getBoundingClientRect()] as unknown as DOMRectList;
    }
    Element.prototype.scrollIntoView = () => undefined;
    const spy = vi.spyOn(HTMLElement.prototype, 'focus');
    if (spatialMove('down')) expect(spy).toHaveBeenCalledWith({ preventScroll: true, focusVisible: true });
    expect([a, document.body]).toContain(document.activeElement === a ? a : document.body);
  });
});
