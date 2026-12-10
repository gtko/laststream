// Télécommande : les listes des Réglages deviennent un bouton « ◀ valeur ▶ » réglé avec gauche / droite.
import { describe, expect, it, vi } from 'vitest';

import { bindSteps, stepSelect, syncSteps } from '../src/ui/settingsTvStep';

function mount() {
  const root = document.createElement('div');
  root.innerHTML = '<div class="set-main"><div class="set-row"><label for="s1"><span class="set-row-l">Tampon</span></label>' +
    '<select class="set-input" id="s1"><option value="a">Petit</option><option value="b" disabled>Moyen</option><option value="c">Grand</option></select></div>' +
    '<select class="set-input" id="s2" disabled><option value="x">Seul</option></select></div>';
  document.body.append(root);
  return root;
}
const key = (el: Element, k: string) => { const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }); el.dispatchEvent(e); return e; };

describe('boutons de valeur', () => {
  it('stepSelect saute les options grisées, s’arrête aux bords ou boucle', () => {
    const root = mount();
    const sel = root.querySelector<HTMLSelectElement>('#s1')!;
    const changed = vi.fn();
    sel.addEventListener('change', changed);
    expect(stepSelect(sel, 1)).toBe(true);
    expect(sel.value).toBe('c');
    expect(stepSelect(sel, 1)).toBe(false);
    expect(stepSelect(sel, 1, true)).toBe(true);
    expect(sel.value).toBe('a');
    expect(stepSelect(sel, -1)).toBe(false);
    expect(changed).toHaveBeenCalledTimes(2);
    root.remove();
  });

  it('un bouton par liste, nommé « réglage : valeur », resynchronisé sans doublon', () => {
    const root = mount();
    syncSteps(root);
    syncSteps(root);
    const btns = root.querySelectorAll<HTMLButtonElement>('[data-set-step]');
    expect(btns.length).toBe(2);
    expect(btns[0]!.textContent).toBe('Petit');
    expect(btns[0]!.getAttribute('aria-label')).toBe('Tampon : Petit');
    expect(btns[1]!.disabled).toBe(true);
    expect(root.querySelector<HTMLSelectElement>('#s1')!.classList.contains('set-step-src')).toBe(true);
    expect(root.querySelector<HTMLSelectElement>('#s1')!.tabIndex).toBe(-1);
    root.remove();
  });

  it('← → changent la valeur sans quitter la ligne, OK passe à la suivante en boucle', () => {
    const root = mount();
    bindSteps(root);
    syncSteps(root);
    const btn = root.querySelector<HTMLButtonElement>('[data-set-step]')!;
    const sel = root.querySelector<HTMLSelectElement>('#s1')!;
    expect(key(btn, 'ArrowRight').defaultPrevented).toBe(true);
    expect(sel.value).toBe('c');
    expect(btn.textContent).toBe('Grand');
    expect(btn.getAttribute('aria-label')).toBe('Tampon : Grand');
    key(btn, 'ArrowLeft');
    expect(sel.value).toBe('a');
    expect(key(btn, 'ArrowDown').defaultPrevented).toBe(false);
    btn.click();
    expect(sel.value).toBe('c');
    btn.click();
    expect(sel.value).toBe('a');
    expect(key(sel, 'ArrowRight').defaultPrevented).toBe(false);
    root.remove();
  });
});
