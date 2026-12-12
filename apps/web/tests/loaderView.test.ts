// Chargeur du lecteur (loaderView.ts) : gabarit, barre de segments, bloc à lire et échappement.
import { beforeEach, describe, expect, it } from 'vitest';
import { loaderHTML, renderLoadContext, renderLoading } from '../src/player/loaderView';

let el: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = loaderHTML();
  el = document.querySelector('.lp-loading') as HTMLElement;
});

describe('chargeur', () => {
  it('segments : faits, en cours, à venir ; boutons selon l’état', () => {
    renderLoading(el, 'Film <i>', 'Lien', { logo: 'l.png', episode: 'S1:É5', source: '4K · VF', steps: ['A', 'B', 'C', 'D'], step: 2, cancel: true, slow: false });
    const li = Array.from(el.querySelectorAll('.lp-steps li'));
    expect(li.map((l) => l.className)).toEqual(['is-done', 'is-done', 'is-active', '']);
    expect(el.classList.contains('is-det')).toBe(true);
    expect((el.querySelector('.lp-load-logo img') as HTMLImageElement).alt).toBe('Film <i>');
    expect(el.querySelector('.lp-load-src')?.textContent).toBe('4K · VF');
    expect((el.querySelector('.lp-cancel') as HTMLElement).hidden).toBe(false);
    expect((el.querySelector('.lp-self') as HTMLElement).hidden).toBe(true);
    renderLoading(el, null, 'Recherche');
    expect(el.querySelectorAll('.lp-steps li')).toHaveLength(0);
    expect(el.classList.contains('is-det')).toBe(false);
    expect(el.querySelector('.lp-load-logo')?.innerHTML).toBe('');
  });

  it('bloc à lire : texte et casting échappés, retiré avec null', () => {
    renderLoadContext(el, { label: 'Résumé', text: '<b>x</b>', people: [{ name: '<script>', role: '', img: 'a.jpg' }] });
    expect(el.querySelector('.lp-load-txt')?.textContent).toBe('<b>x</b>');
    expect(el.querySelector('.lp-load-pn')?.innerHTML).toBe('&lt;script&gt;');
    renderLoadContext(el, null);
    expect(el.classList.contains('has-ctx')).toBe(false);
  });
});
