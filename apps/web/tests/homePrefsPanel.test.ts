import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/ui/dom.js', () => ({ toast: vi.fn() }));

import { bannedGenreIds, isHiddenKey } from '../src/data/homeFilters';
import { homePanelHTML, toggleHidden } from '../src/ui/homeprefs';

afterEach(() => { document.body.innerHTML = ''; });

describe('réglages de l’accueil', () => {
  it('bannir un genre met à jour le compteur, « Tout réinitialiser » les rétablit', () => {
    document.body.innerHTML = '<div class="set-panel">' + homePanelHTML() + '</div>';
    const chip = document.querySelector('[data-ban-genre]') as HTMLElement;
    chip.click();
    expect(chip.getAttribute('aria-checked')).toBe('true');
    expect(bannedGenreIds().size).toBeGreaterThan(0);
    expect((document.querySelector('[data-genres-reset]') as HTMLButtonElement).disabled).toBe(false);
    expect(document.querySelector('[data-genre-count]')?.classList.contains('is-on')).toBe(true);
    (document.querySelector('[data-genres-reset]') as HTMLElement).click();
    expect(bannedGenreIds().size).toBe(0);
    expect(chip.getAttribute('aria-checked')).toBe('false');
  });

  it('masquer puis réafficher un titre, la ligne des titres masqués suit', () => {
    toggleHidden('movie:42', 'Un film');
    expect(isHiddenKey('movie:42')).toBe(true);
    document.body.innerHTML = '<div class="set-panel">' + homePanelHTML() + '</div>';
    expect(document.querySelector('[data-hidden-count]')).not.toBeNull();
    (document.querySelector('[data-ban-genre]') as HTMLElement).click();
    expect(document.querySelector('[data-home-hidden]')).not.toBeNull();
    toggleHidden('movie:42');
    expect(isHiddenKey('movie:42')).toBe(false);
    (document.querySelector('[data-genres-reset]') as HTMLElement).click();
  });
});
