import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/ui/dom.js', () => ({ toast: vi.fn() }));
vi.mock('../src/data/socialStore', () => ({
  getState: () => ({
    friends: [
      { pid: 'b', status: 'offline', handle: { full: 'Bob#1' } },
      { pid: 'a', status: 'online', handle: { full: 'Alice#1' } },
    ],
    household: [{ pid: 'c', status: 'mystère', handle: { full: 'Chloé#1' } }],
  }),
}));

import { metaHTML, ratingList, summaryChip } from '../src/ui/ratings';
import { setupWhy } from '../src/ui/why';
import { sortedFriends } from '../src/ui/partyfriends';

describe('ratings', () => {
  it('liste une puce par source connue, tomate fraîche ou pourrie', () => {
    const fresh = ratingList({ imdb: 7.4, rottentomatoes: 91, rottentomatoes_audience: 40 });
    expect(fresh).toContain('IMDb');
    expect(fresh).toContain('(frais)');
    expect(ratingList({ rottentomatoes: 20 })).toContain('(pourri)');
  });

  it('sans notes ni repli TMDB, rien à afficher', () => {
    expect(ratingList(null)).toBe('');
    expect(summaryChip(undefined)).toBe('');
  });

  it('assemble année, genres (3 au plus), durée et classification', () => {
    const html = metaHTML({ year: 2024 }, { genres: ['Drame', 'Action', 'Comédie', 'Horreur'], runtime: '2 h', cert: '12' });
    expect(html).toContain('<li>2024</li>');
    expect(html).not.toContain('Horreur');
    expect(html).toContain('2 h');
    expect(html).toContain('class="cert"');
    expect(metaHTML({}, { genres: [] })).toBe('');
  });
});

describe('setupWhy', () => {
  it('ignore une carte absente et ne s’installe qu’une fois', () => {
    expect(() => setupWhy(null)).not.toThrow();
    const card = document.createElement('div');
    card.innerHTML = '<p class="f-why-text">Un texte</p>';
    setupWhy(card);
    setupWhy(card);
    expect(card.querySelectorAll('.f-why-inner')).toHaveLength(1);
    expect(card.getAttribute('role')).toBe('button');
    expect(card.querySelector('.f-why-hint')).not.toBeNull();
  });
});

describe('sortedFriends', () => {
  it('met les amis en ligne d’abord, statut inconnu en dernier', () => {
    expect(sortedFriends().map((f) => f.pid)).toEqual(['a', 'b', 'c']);
  });
});
