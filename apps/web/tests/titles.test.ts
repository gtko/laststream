import { describe, expect, it } from 'vitest';
import { displayTitle, logoRank } from '../src/data/titles';

describe('titres originaux', () => {
  const see = { name: 'Jour noir', original_name: 'See', original_language: 'en' };

  it('affiche le titre original anglais quand le réglage est actif', () => {
    expect(displayTitle(see, true)).toBe('See');
    expect(displayTitle(see, false)).toBe('Jour noir');
  });

  it('garde le titre traduit quand l’original n’est pas en alphabet latin', () => {
    expect(displayTitle({ title: 'Le Voyage de Chihiro', original_title: '千と千尋の神隠し', original_language: 'ja' }, true)).toBe('Le Voyage de Chihiro');
  });

  it('retombe sur le titre traduit sans titre original', () => {
    expect(displayTitle({ title: 'Amélie', original_language: 'fr' }, true)).toBe('Amélie');
  });

  it('préfère le logo dans la langue d’origine, puis sans texte', () => {
    const order = ['fr', 'en', null].sort((a, b) => logoRank(a, 'en', true) - logoRank(b, 'en', true));
    expect(order).toEqual(['en', null, 'fr']);
  });

  it('garde le logo français sans le réglage ou pour un original non latin', () => {
    expect(logoRank('fr', 'en', false)).toBeLessThan(logoRank('en', 'en', false));
    expect(logoRank('fr', 'ja', true)).toBeLessThan(logoRank('ja', 'ja', true));
  });
});
