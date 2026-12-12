// Bouton « Suivre » d'une personne (page acteur) : libellé jamais caché par une info-bulle, état « Suivi » au clic.
import { describe, expect, it, vi } from 'vitest';

let following = false;
vi.mock('../src/data/userStore', () => ({
  userStore: {
    isFollowing: () => following,
    setFollow: (_m: unknown, on: boolean) => { following = on; return Promise.resolve(true); },
  },
}));
vi.mock('../src/ui/dom', () => ({ toast: vi.fn(), detailEl: document.createElement('div') }));
vi.mock('../src/ui/state.js', () => ({ state: { model: null, byKey: new Map() }, registerCtxItems: vi.fn() }));

describe('suivre une personne', () => {
  it('bouton à libellé : pas d’info-bulle ; le clic passe à « Suivi » (aria-pressed, is-on)', async () => {
    const { followBtn } = await import('../src/ui/follows');
    document.body.innerHTML = followBtn('person:117642', 'btn btn-ghost', ' data-fname="Jason Momoa"');
    const btn = document.querySelector<HTMLButtonElement>('[data-follow]')!;
    expect(btn.hasAttribute('data-tip')).toBe(false);
    expect(btn.textContent).toBe('Suivre');
    btn.click();
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    expect(btn.classList.contains('is-on')).toBe(true);
    expect(btn.textContent).toBe('Suivi');
    expect(btn.hasAttribute('data-tip')).toBe(false);
  });

  it('bouton icône seule : l’info-bulle reste et suit l’état', async () => {
    const { followBtn } = await import('../src/ui/follows');
    following = false;
    document.body.innerHTML = followBtn('movie:5', 'hc-btn');
    const btn = document.querySelector<HTMLButtonElement>('[data-follow]')!;
    expect(btn.dataset.tip).toBe('Suivre');
    await new Promise((r) => setTimeout(r, 600)); // délai anti-multi-clic du test précédent
    btn.click();
    expect(btn.dataset.tip).toBe('Suivi');
  });
});
