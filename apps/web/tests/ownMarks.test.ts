import { beforeEach, describe, expect, it } from 'vitest';
import { dropOwnMark, loadOwnMarks, ownMarksKey, saveOwnMark } from '../src/player/ownMarks';

describe('repères posés à la main', () => {
  beforeEach(() => globalThis.localStorage?.clear());

  it('gardés par épisode, remplacés par type, retirés sur demande', () => {
    const key = ownMarksKey('tt13622776', 1, 2);
    expect(loadOwnMarks(key)).toEqual([]);
    saveOwnMark(key, 'credits', 2000, 2535);
    saveOwnMark(key, 'credits', 2055, 2535);
    saveOwnMark(key, 'intro', 30, 90);
    expect(loadOwnMarks(key)).toEqual([
      { kind: 'credits', start: 2055, end: 2535, own: true },
      { kind: 'intro', start: 30, end: 90, own: true },
    ]);
    expect(loadOwnMarks(ownMarksKey('tt13622776', 1, 3))).toEqual([]);
    dropOwnMark(key, 'credits');
    expect(loadOwnMarks(key).map((m) => m.kind)).toEqual(['intro']);
  });
});
