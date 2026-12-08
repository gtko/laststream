// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { chunksOf, cuesHash } from '../src/karaoke/engine';
import { syncWindow, voiceLevels } from '../src/karaoke/sync';
import { wordStates, wrapWords } from '../src/karaoke/view';
import { cueWords } from '../src/karaoke/words';

const cue = (start: number, end: number, text = 'a') => ({ start, end, text });

describe('karaoké : passages et affichage', () => {
  it('regroupe les répliques proches en passages de 20 s au plus', () => {
    expect(chunksOf([cue(0, 2), cue(3, 5), cue(10, 12), cue(13, 19), cue(25, 27)])).toEqual([
      { first: 0, last: 1 }, { first: 2, last: 3 }, { first: 4, last: 4 },
    ]);
  });

  it('empreinte stable, sensible au texte et aux heures', () => {
    const a = [cue(1, 2, 'x'), cue(3, 4, 'y')];
    expect(cuesHash(a)).toBe(cuesHash([cue(1, 2, 'x'), cue(3, 4, 'y')]));
    expect(cuesHash(a)).not.toBe(cuesHash([cue(1, 2, 'x'), cue(3.5, 4, 'y')]));
    expect(cuesHash(a)).not.toBe(cuesHash([cue(1, 2, 'x'), cue(3, 4, 'z')]));
  });

  it('mots affichés = mots alignés, balises retirées', () => {
    expect(cueWords('<i>Hello</i> {\\an8}there  you')).toEqual(['Hello', 'there', 'you']);
  });

  it('découpe le sous-titre en mots sans toucher aux balises', () => {
    const el = document.createElement('span');
    el.innerHTML = '<i>Hello there</i> you';
    const spans = wrapWords(el);
    expect(spans.map((s) => s.textContent)).toEqual(['Hello', 'there', 'you']);
    expect(el.querySelector('i')?.querySelectorAll('.kw').length).toBe(2);
    expect(el.textContent).toBe('Hello there you');
  });

  it('état des mots : passé, en cours, à venir', () => {
    const times = new Float32Array([0, 1, 1.2, 2, 3, 4]);
    const a = wordStates(times, 0.5);
    expect(a[0]).toBeCloseTo(0.5 / 1.2); // le mot s'étire jusqu'au début du suivant
    expect(a.slice(1)).toEqual([0, 0]);
    const s = wordStates(times, 1.1);
    expect(s[0]).toBeGreaterThan(0.9); // reste en cours jusqu'au mot suivant
    expect(wordStates(times, 2.7)).toEqual([-1, -1, 0]); // fin étirée de 0,6 s au plus
    expect(wordStates(times, 5)).toEqual([-1, -1, -1]);
  });
});

describe('synchro par le son', () => {
  it('fenêtre de deux minutes à partir de la prochaine réplique', () => {
    const cues = [cue(5, 6), cue(100, 101), cue(400, 401)];
    expect(syncWindow(cues, 90, (t) => t, 3000)).toEqual([90, 210]);
    expect(syncWindow(cues, 0, (t) => t + 20, 3000)).toEqual([15, 135]);
    expect(syncWindow(cues, 0, (t) => t, 60)).toEqual([0, 60]);
    expect(syncWindow(cues, 500, (t) => t, 3000)).toBeNull();
  });

  it('la voix (1 kHz) pèse plus que le silence, un niveau toutes les 100 ms', () => {
    const pcm = new Float32Array(16000);
    for (let i = 8000; i < 16000; i++) pcm[i] = 0.3 * Math.sin((2 * Math.PI * 1000 * i) / 16000);
    const lv = voiceLevels(pcm, 10);
    expect(lv.length).toBe(10);
    expect(lv[0]!.t).toBe(10);
    expect(lv[9]!.t).toBeCloseTo(10.9);
    expect(lv[8]!.v).toBeGreaterThan(lv[1]!.v + 0.3);
    expect(lv.every((x) => x.v >= 0 && x.v <= 1)).toBe(true);
  });
});
