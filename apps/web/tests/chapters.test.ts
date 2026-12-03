import { describe, expect, it } from 'vitest';
import { buildChapters, candidates, chapterAt, chapterJump, cleanText, cuesOnVideo, isGenericTitle, isSoundOnly, peaksOf, rhythmCurve, shortQuote, targetCount } from '../src/player/chapters';
import { addRange, coveredIn, CutDetector, decodeCuts, encodeCuts, frameSignature, mergeCuts, sigDistance } from '../src/player/sceneCuts';
import type { Cue } from '../src/player/subs';
import { keyToAction } from '../src/player/keys';

/** Image unie w × h de couleur (r, g, b), avec un carré clair optionnel. */
function frame(w: number, h: number, rgb: [number, number, number], square = false): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const on = square && x < w / 3 && y < h / 2;
    out[i] = on ? 250 : rgb[0];
    out[i + 1] = on ? 250 : rgb[1];
    out[i + 2] = on ? 250 : rgb[2];
    out[i + 3] = 255;
  }
  return out;
}

/** Conversation continue de `from` à `to` : une réplique toutes les 3 s. */
function talk(from: number, to: number, text = 'Une phrase assez banale ici'): Cue[] {
  const out: Cue[] = [];
  for (let t = from; t + 2 <= to; t += 3) out.push({ start: t, end: t + 2, text });
  return out;
}

describe('sceneCuts', () => {
  it('distingue deux plans différents de deux images proches', () => {
    const a = frameSignature(frame(32, 18, [40, 60, 90]), 32, 18);
    const b = frameSignature(frame(32, 18, [42, 61, 92]), 32, 18);
    const c = frameSignature(frame(32, 18, [200, 120, 30], true), 32, 18);
    expect(sigDistance(a, b)).toBeLessThan(0.05);
    expect(sigDistance(a, c)).toBeGreaterThan(0.3);
  });

  it('détecte une coupure franche, pas un fondu au noir ni un saut dans la vidéo', () => {
    const det = new CutDetector();
    const blue = frameSignature(frame(32, 18, [40, 60, 90]), 32, 18);
    const orange = frameSignature(frame(32, 18, [200, 120, 30], true), 32, 18);
    const black = frameSignature(frame(32, 18, [2, 2, 2]), 32, 18);
    for (let t = 0; t < 5; t++) expect(det.push(t, blue)).toBeNull();
    const cut = det.push(5, orange);
    expect(cut).not.toBeNull();
    expect(cut!.t).toBe(4.5);
    // Saut de 60 s : la paire n'est pas comparée.
    expect(det.push(65, blue)).toBeNull();
    det.reset();
    expect(det.push(70, black)).toBeNull();
    expect(det.push(71, black)).toBeNull();
  });

  it('fusionne les plages et compte la couverture', () => {
    let r = addRange([], 10, 20);
    r = addRange(r, 20.5, 30);
    r = addRange(r, 50, 60);
    expect(r).toEqual([[10, 30], [50, 60]]);
    expect(coveredIn(r, 0, 55)).toBe(25);
  });

  it('garde la plus forte de deux coupures proches, et se relit après encodage', () => {
    const cuts = mergeCuts([{ t: 10, s: 0.3 }], [{ t: 10.5, s: 0.6 }, { t: 40, s: 0.5 }]);
    expect(cuts).toEqual([{ t: 10.5, s: 0.6 }, { t: 40, s: 0.5 }]);
    const back = decodeCuts(JSON.parse(JSON.stringify(encodeCuts(cuts, [[0, 60]]))));
    expect(back).toEqual({ cuts, ranges: [[0, 60]] });
    expect(decodeCuts({ v: 2 })).toEqual({ cuts: [], ranges: [] });
  });
});

describe('chapters : textes', () => {
  it('nettoie les répliques et repère les descriptions sonores', () => {
    expect(cleanText('<i>- JOHN: Salut\n- Ça va ?</i>')).toBe('Salut Ça va ?');
    expect(isSoundOnly('[Musique]')).toBe(true);
    expect(isSoundOnly('♪ la la ♪')).toBe(false);
    expect(isSoundOnly('♪ ♪')).toBe(true);
    expect(shortQuote('Ceci est une réplique très longue qui ne tiendra jamais dans la petite fenêtre au-dessus de la barre')).toMatch(/…$/);
  });

  it('écarte les titres de chapitre sans contenu', () => {
    expect(isGenericTitle('Chapter 03')).toBe(true);
    expect(isGenericTitle('00:12:00.000')).toBe(true);
    expect(isGenericTitle('La tempête')).toBe(false);
  });
});

describe('buildChapters', () => {
  const D = 2 * 3600;

  it('découpe aux longs silences et numérote les scènes entre intro et générique', () => {
    const cues = [...talk(100, 1000), ...talk(1040, 2000), ...talk(2030, 3600), ...talk(3700, 7000)];
    const segments = [{ kind: 'intro' as const, start: 0, end: 90 }, { kind: 'credits' as const, start: 7020, end: D }];
    const ch = buildChapters({ duration: D, cues, cuts: [], covered: [], segments });
    expect(ch[0]).toMatchObject({ kind: 'intro', start: 0, end: 90 });
    expect(ch[ch.length - 1]).toMatchObject({ kind: 'credits', start: 7020, end: D });
    const starts = ch.filter((c) => c.kind === 'scene').map((c) => Math.round(c.start));
    expect(starts).toEqual(expect.arrayContaining([1037, 2027, 3697]));
    expect(ch.filter((c) => c.kind === 'scene').map((c) => c.n)).toEqual(starts.map((_, i) => i + 1));
    expect(ch.find((c) => c.n === 1)!.quote).toBe('Une phrase assez banale ici');
    // Chapitres contigus de 0 à la fin.
    ch.forEach((c, i) => { if (i) expect(c.start).toBe(ch[i - 1].end); });
  });

  it('cale le changement sur la coupure franche vue dans le silence', () => {
    const cues = [...talk(0, 1000), ...talk(1020, 3000)];
    const ch = buildChapters({ duration: 3000, cues, cuts: [{ t: 1003.5, s: 0.7 }], covered: [[990, 1030]], segments: [] });
    expect(ch.map((c) => c.start)).toContain(1003.5);
  });

  it('ignore un silence regardé sans aucune coupure (plan fixe)', () => {
    const cues = [...talk(0, 1000), ...talk(1012, 3000)];
    expect(candidates({ duration: 3000, cues, cuts: [], covered: [[900, 1100]], segments: [] })).toEqual([]);
  });

  it('prend les chapitres nommés du fichier quand il en a', () => {
    const named = [{ start: 0, end: null, title: 'Chapter 1' }, { start: 600, end: null, title: 'La tempête' }, { start: 1500, end: null, title: 'Le naufrage' }];
    const ch = buildChapters({ duration: 3000, cues: [], cuts: [], covered: [], segments: [], named });
    expect(ch.map((c) => [c.start, c.title])).toEqual([[0, undefined], [600, 'La tempête'], [1500, 'Le naufrage']]);
  });

  it('ne rend rien sans de quoi découper', () => {
    expect(buildChapters({ duration: 3000, cues: [], cuts: [], covered: [], segments: [] })).toEqual([]);
    expect(buildChapters({ duration: 0, cues: talk(0, 100), cuts: [], covered: [], segments: [] })).toEqual([]);
  });

  it('vise peu de scènes pour un épisode, beaucoup pour un film', () => {
    expect(targetCount(22 * 60)).toBe(4);
    expect(targetCount(2 * 3600)).toBe(20);
  });
});

describe('navigation entre scènes', () => {
  const ch = [{ start: 0, end: 100, kind: 'scene' as const }, { start: 100, end: 300, kind: 'scene' as const }, { start: 300, end: 400, kind: 'credits' as const }];
  it('va à la scène suivante, et en arrière au début de la scène puis à la précédente', () => {
    expect(chapterAt(ch, 150)).toBe(1);
    expect(chapterAt(ch, 400)).toBe(2);
    expect(chapterJump(ch, 150, 1)!.start).toBe(300);
    expect(chapterJump(ch, 150, -1)!.start).toBe(100);
    expect(chapterJump(ch, 102, -1)!.start).toBe(0);
    expect(chapterJump(ch, 350, 1)).toBeNull();
  });
});

describe('rhythmCurve', () => {
  it('monte sur les scènes d’action décrites dans les sous-titres et les plans rapides', () => {
    const D = 3600;
    const cues: Cue[] = [...talk(0, 1700, 'On parle tranquillement de choses et d’autres')];
    for (let t = 1800; t < 2100; t += 2) cues.push({ start: t, end: t + 1, text: t % 4 ? '[Explosion]' : 'Cours !' });
    cues.push(...talk(2200, 3600, 'Encore une longue conversation calme ici'));
    const cuts = Array.from({ length: 150 }, (_, i) => ({ t: 1800 + i * 2, s: 0.6 }));
    const r = rhythmCurve({ duration: D, cues, cuts, covered: [[1700, 2200]] }, 60)!;
    expect(r.v).toHaveLength(60);
    const at = (t: number): number => r.v[Math.floor(t / 60)];
    expect(at(1950)).toBeGreaterThan(0.8);
    expect(at(600)).toBeLessThan(0.3);
    expect(r.peaks.length).toBeGreaterThanOrEqual(1);
    expect(r.peaks.some((p) => p >= 30 && p <= 35)).toBe(true);
  });

  it('rien sans sous-titres ni images vues', () => {
    expect(rhythmCurve({ duration: 3600, cues: [], cuts: [], covered: [] })).toBeNull();
  });

  it('garde les sommets espacés, 3 au plus', () => {
    const v = Array.from({ length: 40 }, (_, i) => ([5, 6, 15, 25, 35].includes(i) ? 0.9 : 0.1));
    expect(peaksOf(v)).toEqual([5, 15, 25]);
  });

  it('remet les sous-titres décalés à l’heure de la vidéo', () => {
    expect(cuesOnVideo([{ start: 10, end: 12, text: 'a' }], 2, 1)).toEqual([{ start: 12, end: 14, text: 'a' }]);
  });
});

describe('touches des scènes', () => {
  it('PageSuiv / PagePréc et CH+ / CH− changent de scène', () => {
    const ctx = { panelOpen: false, typing: false };
    expect(keyToAction('PageDown', ctx)).toEqual({ type: 'chapter', dir: 1 });
    expect(keyToAction('ChannelUp', ctx)).toEqual({ type: 'chapter', dir: -1 });
  });
});
