// Lecture directe d'un titre du catalogue : un film tel quel, une série à l'épisode en cours ou au premier.
import { afterEach, describe, expect, it, vi } from 'vitest';
const cw = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock('../src/data/userStore', () => ({ userStore: { continueWatching: () => cw.list } }));
import { directPlayRequest } from '../src/ui/playRequest';
import { state } from '../src/ui/state.js';

afterEach(() => { state.byKey.clear(); cw.list = []; });

describe('directPlayRequest', () => {
  it('rien pour une clé inconnue', () => {
    expect(directPlayRequest('movie:1')).toBeNull();
  });

  it('un film se lit sans saison ni épisode', () => {
    state.byKey.set('movie:603', { type: 'movie', id: 603, name: 'Matrix' });
    expect(directPlayRequest('movie:603')).toEqual({ type: 'movie', id: '603', name: 'Matrix', season: null, episode: null, key: 'movie:603' });
  });

  it('une série reprend à l’épisode en cours, sinon au premier', () => {
    state.byKey.set('tv:7', { type: 'tv', id: 7, name: 'Série' });
    cw.list = [{ type: 'movie', id: 7, season: 1 }, { type: 'tv', id: 7, season: 2, episode: 4 }];
    expect(directPlayRequest('tv:7')).toMatchObject({ season: 2, episode: 4 });
    cw.list = [];
    expect(directPlayRequest('tv:7')).toMatchObject({ season: 1, episode: 1 });
  });
});
