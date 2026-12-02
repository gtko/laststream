import { describe, expect, it } from 'vitest';
import { aiPayload, aiResults, findInSources, highlightHtml, pickDialogTracks, videoTime, wantsAi, type DialogSource } from '../src/player/dialogFind';

const fr: DialogSource = { lang: 'fr', offset: 2, rate: 1, cues: [
  { start: 10, end: 12, text: 'Luke, je suis ton père.' },
  { start: 100, end: 102, text: 'Que la force soit avec toi.' },
] };
const en: DialogSource = { lang: 'en', offset: 0, rate: 1.001, cues: [
  { start: 12, end: 14, text: 'Luke, I am your father.' },
  { start: 102.5, end: 104, text: 'May the Force be with you.' },
] };

describe('findInSources', () => {
  it('cale le moment sur la vidéo et fusionne un même moment trouvé dans deux langues', () => {
    const r = findInSources([fr, en], 'je suis ton pere');
    expect(r).toHaveLength(1);
    expect(r[0].time).toBe(12);
    expect(r[0].lang).toBe('fr');
  });
  it('trouve dans la langue de la requête, même si la piste affichée est une autre', () => {
    const r = findInSources([fr, en], 'may the force be with you');
    expect(r[0].lang).toBe('en');
    expect(r[0].time).toBeCloseTo(102.6, 1);
  });
});

describe('repli IA', () => {
  it('proposé quand rien de net, pas pour un mot seul', () => {
    expect(wantsAi('la scène du combat final', [])).toBe(true);
    expect(wantsAi('rosebud', [])).toBe(false);
    expect(wantsAi('je suis ton père', findInSources([fr], 'je suis ton père'))).toBe(false);
  });
  it('index de lignes → moments', () => {
    const { lines, map } = aiPayload(fr);
    expect(lines).toEqual(['Luke, je suis ton père.', 'Que la force soit avec toi.']);
    expect(aiResults(fr, map, [{ i: 1, why: 'la bénédiction' }, { i: 9, why: 'hors liste' }])).toEqual([
      { time: 102, text: 'Que la force soit avec toi.', score: 0, lang: 'fr', matched: [], why: 'la bénédiction' },
    ]);
  });
});

describe('pickDialogTracks', () => {
  const tracks = [
    { id: 'a', lang: 'en', url: 'https://x/a', origin: 'external' },
    { id: 'b', lang: 'fr', url: 'https://x/b', origin: 'external' },
    { id: 'c', lang: 'fr', origin: 'embedded' },
    { id: 'd', lang: 'de', url: 'https://x/d', origin: 'external' },
  ];
  it('langue voulue d abord, puis la langue d origine, pistes avec adresse seulement', () => {
    expect(pickDialogTracks(tracks, ['fr', 'fr', 'en']).map((t) => t.id)).toEqual(['b', 'a']);
    expect(pickDialogTracks(tracks, ['fr', 'en'], ['fr'], 1).map((t) => t.id)).toEqual(['a']);
    expect(pickDialogTracks(tracks, ['ja']).map((t) => t.id)).toEqual(['a']);
  });
});

describe('aide', () => {
  it('videoTime tient compte du décalage et de la vitesse', () => {
    expect(videoTime({ offset: -1, rate: 1.04 }, 100)).toBeCloseTo(103);
    expect(videoTime({ offset: -5, rate: 1 }, 2)).toBe(0);
  });
  it('highlightHtml échappe et surligne sans accents', () => {
    expect(highlightHtml('Je suis ton <père>', ['pere'])).toBe('Je suis ton &lt;<mark>père</mark>&gt;');
  });
});

import { keyToAction } from '../src/player/keys';

describe('touche D', () => {
  it('ouvre la recherche dans les dialogues, sauf pendant une saisie', () => {
    expect(keyToAction('d', { panelOpen: false, typing: false })).toEqual({ type: 'dialog' });
    expect(keyToAction('D', { panelOpen: true, typing: false })).toEqual({ type: 'dialog' });
    expect(keyToAction('d', { panelOpen: false, typing: true })).toBeNull();
  });
});
