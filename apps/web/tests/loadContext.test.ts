// Écran d'attente du lecteur : contenu à lire pendant la préparation (Précédemment, résumé, casting).
import { describe, expect, it } from 'vitest';
import { clipText, loadContextOf, type LoadContextInput } from '../src/player/loadContext';

const base = (over: Partial<LoadContextInput> = {}): LoadContextInput => ({
  type: 'tv', season: 1, episode: 5, overview: 'Résumé de la série.', hideSpoilers: false,
  episodes: [{ episode: 4, overview: 'Mara soupçonne Jonas.' }, { episode: 5, overview: 'Le passager se montre.' }],
  cast: [{ name: 'Ana', character: 'Mara', profilePath: '/a.jpg' }, { name: 'Sans photo' }],
  imgOf: (p) => 'img' + p,
  labels: { previously: (n) => 'Précédemment · É' + n, episode: 'Cet épisode', film: 'Résumé' },
  ...over,
});

describe('loadContextOf', () => {
  it('série : résumé de l’épisode précédent, casting avec photo seulement', () => {
    expect(loadContextOf(base())).toEqual({ label: 'Précédemment · É4', text: 'Mara soupçonne Jonas.', people: [{ name: 'Ana', role: 'Mara', img: 'img/a.jpg' }] });
  });

  it('premier épisode : résumé de l’épisode, sauf en mode zéro spoiler', () => {
    const one = base({ episode: 1, episodes: [{ episode: 1, overview: 'Le départ.' }] });
    expect(loadContextOf(one)?.label).toBe('Cet épisode');
    expect(loadContextOf(one)?.text).toBe('Le départ.');
    const safe = loadContextOf({ ...one, hideSpoilers: true });
    expect(safe).toEqual({ label: '', text: '', people: [{ name: 'Ana', role: 'Mara', img: 'img/a.jpg' }] });
  });

  it('épisode précédent sans résumé ni épisodes chargés : retombe sur l’épisode ou rien', () => {
    expect(loadContextOf(base({ episodes: [{ episode: 4 }, { episode: 5, overview: 'Le passager.' }] }))?.label).toBe('Cet épisode');
    expect(loadContextOf(base({ episodes: undefined, cast: [] }))).toBeNull();
  });

  it('film : son résumé ; rien du tout : null', () => {
    expect(loadContextOf(base({ type: 'movie', cast: [] }))).toEqual({ label: 'Résumé', text: 'Résumé de la série.', people: [] });
    expect(loadContextOf(base({ type: 'movie', overview: '', cast: undefined }))).toBeNull();
  });

  it('casting limité à 4 personnes', () => {
    const cast = Array.from({ length: 6 }, (_, i) => ({ name: 'P' + i, profilePath: '/' + i }));
    expect(loadContextOf(base({ cast }))?.people).toHaveLength(4);
  });
});

describe('clipText', () => {
  it('garde un texte court tel quel, espaces resserrés', () => {
    expect(clipText('  Un   texte\ncourt. ')).toBe('Un texte court.');
  });
  it('coupe un texte long sur un mot, avec points de suspension', () => {
    const out = clipText('mot '.repeat(100), 40);
    expect(out.endsWith('mot…')).toBe(true);
    expect(out.length).toBeLessThanOrEqual(41);
  });
  it('coupe au caractère quand aucun espace ne tombe assez loin', () => {
    expect(clipText('a'.repeat(50), 10)).toBe('a'.repeat(10) + '…');
  });
});
