import { describe, expect, it } from 'vitest';
import { companyMatches, studioCandidate, findStudio, studioIds, studioLabel, studioParams, studioQueryOk } from '../src/ui/searchStudio.js';

const DISNEY = [
  { id: 2, name: 'Walt Disney Pictures' },
  { id: 6125, name: 'Walt Disney Animation Studios' },
  { id: 5391, name: 'Disneytoon Studios' },
  { id: 3475, name: 'Disney Channel' },
  { id: 99, name: 'Ardisney Films' },
];

describe('studios dans la recherche', () => {
  it('ne cherche un studio que pour une requête courte d’au moins 3 lettres', () => {
    expect(studioQueryOk('disney')).toBe(true);
    expect(studioQueryOk('di')).toBe(false);
    expect(studioQueryOk('un film avec un lion qui chante')).toBe(false);
  });

  it('retrouve le studio dans une phrase', () => {
    expect(studioCandidate('disney')).toBe('disney');
    expect(studioCandidate('tous les film de disney')).toBe('disney');
    expect(studioCandidate('Films Pixar')).toBe('pixar');
    expect(studioCandidate('all Studio Ghibli movies')).toBe('ghibli');
    expect(studioCandidate('le film avec le robot qui tombe amoureux')).toBeNull();
    expect(studioCandidate('tous les films')).toBeNull();
  });

  it('garde les sociétés dont un mot commence par chaque mot de la requête', () => {
    expect(companyMatches('Walt Disney Pictures', 'disney')).toBe(true);
    expect(companyMatches('Disneytoon Studios', 'Disney')).toBe(true);
    expect(companyMatches('Ardisney Films', 'disney')).toBe(false);
    expect(companyMatches('Studio Ghibli', 'ghibli')).toBe(true);
    expect(companyMatches('Warner Bros. Pictures', 'warner bros')).toBe(true);
  });

  it('liste les identifiants sans doublon et compose discover/movie', () => {
    const ids = studioIds([...DISNEY, DISNEY[0]], 'disney');
    expect(ids).toEqual([2, 6125, 5391, 3475]);
    expect(studioParams(ids, 1)).toEqual({ with_companies: '2|6125|5391|3475', sort_by: 'popularity.desc', 'vote_count.gte': '30', include_adult: 'false' });
    expect(studioParams(ids, 3).page).toBe('3');
  });

  it('affiche le nom exact de la société, sinon la requête avec majuscules', () => {
    expect(studioLabel([{ id: 3, name: 'Pixar' }], 'pixar')).toBe('Pixar');
    expect(studioLabel(DISNEY, 'disney')).toBe('Disney');
  });

  it('lit les pages suivantes seulement si la première correspond', async () => {
    const calls: string[] = [];
    const tmdb = async (_p: string, params: Record<string, string>) => {
      calls.push(params.page || '1');
      return params.page === '2' ? { results: [{ id: 10342, name: 'Disney Junior' }] } : { results: DISNEY, total_pages: 2 };
    };
    expect(await findStudio('disney', tmdb)).toEqual({ name: 'Disney', ids: [2, 6125, 5391, 3475, 10342] });
    expect(calls).toEqual(['1', '2']);
    calls.length = 0;
    expect(await findStudio('batman', async () => ({ results: [{ id: 1, name: 'Gotham Films' }], total_pages: 5 }))).toBeNull();
  });
});
