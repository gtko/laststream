import { describe, expect, it } from 'vitest';
import { compactDialog, dialogClock, dialogQuery, looksLikeQuote, normalizeDialog, parseSubtitles, searchDialog, wordSimilarity } from '../src/dialog.js';

const SRT = `1
00:01:00,000 --> 00:01:02,000
Luke, tu ne connais pas
le pouvoir du côté obscur.

2
00:01:02,500 --> 00:01:04,000
Obi-Wan ne t'a jamais dit
ce qui est arrivé à ton père.

3
00:01:04,200 --> 00:01:06,000
- Il m'en a assez dit !
- Il m'a dit que vous l'aviez tué.

4
00:01:06,800 --> 00:01:08,000
Non.

5
00:01:08,200 --> 00:01:10,000
<i>Je suis ton père.</i>

6
01:42:10,000 --> 01:42:12,000
Rosebud.
`;

const cues = parseSubtitles(SRT);

describe('dialogQuery', () => {
  it('extrait la citation entre guillemets', () => {
    expect(dialogQuery('la scène où il dit "je suis ton père"')).toEqual({ quote: 'je suis ton père', quoted: true });
    expect(dialogQuery('la scène où il dit « je suis ton père »').quote).toBe('je suis ton père');
  });
  it('retire le préambule sans guillemets', () => {
    expect(dialogQuery('la scène où il dit je suis ton père').quote).toBe('je suis ton père');
    expect(dialogQuery('the scene where he says I am your father').quote).toBe('I am your father');
    expect(dialogQuery('la escena donde dice yo soy tu padre').quote).toBe('yo soy tu padre');
  });
  it('laisse une description telle quelle', () => {
    expect(dialogQuery('la scène où ils se battent sur le pont')).toEqual({ quote: 'ils se battent sur le pont', quoted: false });
    expect(dialogQuery('je suis ton père').quote).toBe('je suis ton père');
  });
});

describe('looksLikeQuote', () => {
  it('repère une réplique citée', () => {
    expect(looksLikeQuote('« je suis ton père »')).toBe(true);
    expect(looksLikeQuote('le film où il dit je suis ton père')).toBe(true);
    expect(looksLikeQuote('the movie where he says I am your father')).toBe(true);
  });
  it('ignore un titre ou une description', () => {
    expect(looksLikeQuote('star wars')).toBe(false);
    expect(looksLikeQuote('film avec un robot amoureux')).toBe(false);
  });
});

describe('normalizeDialog', () => {
  it('retire accents, ponctuation, balises', () => {
    expect(normalizeDialog('<i>Je suis ton Père !</i>')).toBe('je suis ton pere');
    expect(normalizeDialog("L'œuvre, c'est ça.")).toBe('l oeuvre c est ca');
    expect(normalizeDialog('Straße')).toBe('strasse');
  });
});

describe('wordSimilarity', () => {
  it('tolère une faute, un préfixe et un pluriel', () => {
    expect(wordSimilarity('pere', 'pere')).toBe(1);
    expect(wordSimilarity('peer', 'pere')).toBe(0);
    expect(wordSimilarity('obscru', 'obscur')).toBeGreaterThan(0);
    expect(wordSimilarity('pouv', 'pouvoir')).toBeGreaterThan(0.8);
    expect(wordSimilarity('fathers', 'father')).toBeGreaterThan(0.7);
    expect(wordSimilarity('le', 'les')).toBe(0);
  });
});

describe('searchDialog', () => {
  it('trouve la réplique exacte avec son minutage', () => {
    const [hit] = searchDialog(cues, 'la scène où il dit "je suis ton père"');
    expect(hit.text).toBe('Je suis ton père.');
    expect(hit.start).toBe(68.2);
    expect(hit.score).toBe(1);
  });
  it('tolère fautes et accents oubliés', () => {
    const [hit] = searchDialog(cues, 'je suis ton pere');
    expect(hit.start).toBe(68.2);
    const [typo] = searchDialog(cues, 'pouvoir du coté obscru');
    expect(typo.start).toBe(60);
  });
  it('réunit une phrase coupée sur deux sous-titres', () => {
    const [hit] = searchDialog(cues, 'ne t a jamais dit ce qui est arrivé à ton père');
    expect(hit.first).toBe(1);
    expect(hit.score).toBeGreaterThan(0.9);
  });
  it('un seul mot : il faut le trouver vraiment', () => {
    expect(searchDialog(cues, 'rosebud')[0].start).toBe(6130);
    expect(searchDialog(cues, 'bouton')).toEqual([]);
  });
  it('ne renvoie rien sans rapport', () => {
    expect(searchDialog(cues, 'les sanglots longs des violons')).toEqual([]);
  });
  it('écritures sans espaces : bigrammes', () => {
    const ja = parseSubtitles('1\n00:00:01,000 --> 00:00:02,000\n私はあなたの父だ\n');
    expect(searchDialog(ja, 'あなたの父')[0]?.start).toBe(1);
  });
  it('tient sur un film entier sans traîner', () => {
    const many = Array.from({ length: 2000 }, (_, i) => ({ start: i * 3, end: i * 3 + 2, text: `Réplique numéro ${i} avec des mots variés ${i % 97} et encore ${i % 13}` }));
    many[1500] = { start: 4500, end: 4502, text: 'Je suis ton père.' };
    const t0 = performance.now();
    expect(searchDialog(many, 'je suis ton pere')[0].start).toBe(4500);
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});

describe('aide', () => {
  it('dialogClock', () => {
    expect(dialogClock(68.2)).toBe('1:08');
    expect(dialogClock(6130)).toBe('1:42:10');
  });
  it('compactDialog réduit sous la limite', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({ start: i, end: i + 1, text: 'Une réplique assez longue numéro ' + i }));
    const { lines, map } = compactDialog(many, 6000);
    expect(lines.join('').length).toBeLessThan(6000);
    expect(map[1]).toBeGreaterThan(1);
  });
});
