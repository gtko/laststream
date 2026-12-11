import { describe, expect, it } from 'vitest';
import { TV_QUERY_MAX, applyTvKey, typedKey } from '../src/ui/searchTv';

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
