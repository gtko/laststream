import { beforeEach, describe, expect, it } from 'vitest';
import { removeVideoResume, saveVideoResume, videoResumeAt, videoResumeList } from '../src/data/videoResume';

const ID = 'dQw4w9WgXcQ';

describe('vidéos YouTube à reprendre', () => {
  beforeEach(() => localStorage.clear());

  it('garde une vidéo entamée et sa position (3 s avant)', () => {
    saveVideoResume({ id: ID, t: 'Titre', c: 'Chaîne', pos: 120, dur: 600 });
    expect(videoResumeList()).toMatchObject([{ id: ID, t: 'Titre', c: 'Chaîne', pos: 120, dur: 600 }]);
    expect(videoResumeAt(ID)).toBe(117);
  });

  it('ignore le tout début et retire une vidéo presque finie', () => {
    saveVideoResume({ id: ID, t: 'T', c: 'C', pos: 10, dur: 600 });
    expect(videoResumeList()).toEqual([]);
    saveVideoResume({ id: ID, t: 'T', c: 'C', pos: 300, dur: 600 });
    saveVideoResume({ id: ID, t: 'T', c: 'C', pos: 590, dur: 600 });
    expect(videoResumeList()).toEqual([]);
  });

  it('retire à la demande et refuse un identifiant invalide', () => {
    saveVideoResume({ id: 'bad', t: '', c: '', pos: 100, dur: 600 });
    saveVideoResume({ id: ID, t: '', c: '', pos: 100, dur: 600 });
    expect(videoResumeList()).toHaveLength(1);
    removeVideoResume(ID);
    expect(videoResumeAt(ID)).toBe(0);
  });
});
