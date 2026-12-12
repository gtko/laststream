import { describe, expect, it } from 'vitest';
import { TV_QUERY_MAX, applyTvKey, paintSuggest, typedKey } from '../src/ui/searchTv';

const press = (key: string, mods: Partial<KeyboardEvent> = {}) => typedKey({ key, ctrlKey: false, metaKey: false, altKey: false, ...mods } as KeyboardEvent);

describe('clavier à l’écran de la recherche TV', () => {
  it('ajoute lettres et chiffres, efface, vide', () => {
    expect(applyTvKey('nu', 'i')).toBe('nui');
    expect(applyTvKey('nui', 'back')).toBe('nu');
    expect(applyTvKey('', 'back')).toBe('');
    expect(applyTvKey('nuit', 'clear')).toBe('');
  });
  it('un seul espace, jamais en tête', () => {
    expect(applyTvKey('', 'space')).toBe('');
    expect(applyTvKey('nuit', 'space')).toBe('nuit ');
    expect(applyTvKey('nuit ', 'space')).toBe('nuit ');
  });
  it('borne la longueur', () => {
    expect(applyTvKey('a'.repeat(TV_QUERY_MAX), 'b')).toHaveLength(TV_QUERY_MAX);
  });
  it('reprend les touches d’un vrai clavier, pas les raccourcis ni les flèches', () => {
    expect(press('N')).toBe('n');
    expect(press('é')).toBe('é');
    expect(press('7')).toBe('7');
    expect(press(' ')).toBe('space');
    expect(press('Backspace')).toBe('back');
    expect(press('ArrowLeft')).toBeNull();
    expect(press('Enter')).toBeNull();
    expect(press('/')).toBeNull();
    expect(press('a', { ctrlKey: true })).toBeNull();
  });
});

describe('suggestions façon Netflix', () => {
  const mount = () => {
    document.body.innerHTML = '<div class="search-root"><div id="srch-sugg" hidden></div><button data-tvs-key="a">a</button></div>';
    return document.querySelector('.search-root')!;
  };
  const shown = () => Array.from(document.querySelectorAll<HTMLButtonElement>('#srch-sugg .tvs-sug'), (b) => b.dataset.recent);
  const items = [{ name: 'Kingsman' }, { name: 'Märchen' }, { name: 'Margot Robbie' }, { title: 'La Mar' }, { name: 'Mar' }, { name: 'margot robbie' }, { name: 'Le Marin' }, { name: 'Marvel' }, { name: 'Mary' }, { name: '' }];

  it('commence par la saisie d’abord, puis un mot qui commence par elle, sans doublon ni la saisie, 5 au plus', () => {
    const root = mount();
    paintSuggest(root, 'mar', items);
    expect(shown()).toEqual(['Märchen', 'Margot Robbie', 'Marvel', 'Mary', 'La Mar']);
    expect(document.getElementById('srch-sugg')!.hidden).toBe(false);
  });
  it('se vide sous 2 lettres et sans emplacement ne fait rien', () => {
    const root = mount();
    paintSuggest(root, 'm', items);
    expect(shown()).toEqual([]);
    expect(document.getElementById('srch-sugg')!.hidden).toBe(true);
    expect(() => paintSuggest(null, 'mar', items)).not.toThrow();
  });
  it('garde la télécommande dans la liste quand elle s’y trouvait', () => {
    const root = mount();
    paintSuggest(root, 'mar', items);
    document.querySelector<HTMLButtonElement>('.tvs-sug')!.focus();
    paintSuggest(root, 'marg', items);
    expect(document.activeElement?.textContent).toBe('Margot Robbie');
    paintSuggest(root, 'zzz', items);
    expect(document.activeElement?.getAttribute('data-tvs-key')).toBe('a');
  });
});
