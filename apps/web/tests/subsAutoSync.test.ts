import { describe, expect, it } from 'vitest';
import { findSync, syncTrusted, type LevelSample } from '../src/player/subsync';
import { probLevels, recheckFromAudio, syncFromAudio, voiceSamples, SYNC_RATES } from '../src/karaoke/sync';
import type { AudioReader } from '../src/karaoke/audio';

/* Synchro automatique des sous-titres externes (LAST-1742) : grands décalages, choix de la version, vérification en cours de film. */

type C = { start: number; end: number; text: string };
const makeCues = (n = 60, seed = 3): C[] => {
  const cues: C[] = [];
  let t = 5;
  for (let i = 0; i < n; i++) {
    const len = 1.5 + ((i * seed * 7) % 5) * 0.5;
    cues.push({ start: t, end: t + len, text: 'x' });
    t += len + 1.5 + ((i * seed * 5) % 7) * 0.7;
  }
  return cues;
};
const speech = (cues: C[], offset: number, from: number, until: number): LevelSample[] => {
  const out: LevelSample[] = [];
  for (let t = from; t < until; t += 0.1) {
    const st = t - offset;
    const talking = cues.some((c) => st >= c.start && st < c.end);
    out.push({ t, v: (talking ? 0.2 : 0.01) + ((Math.round(t * 1000) * 7) % 5) / 500 });
  }
  return out;
};

/** Faux son : un signal à 1 kHz pendant les répliques décalées de `offset`, silence ailleurs. */
function fakeReader(cues: C[], offset: number, duration = 600): AudioReader & { reads: number } {
  const r = {
    size: 1e6, duration, startTime: 0, reads: 0,
    async read(a: number, b: number) {
      r.reads++;
      const rate = 16000;
      const data = new Float32Array(Math.round((b - a) * rate));
      for (let i = 0; i < data.length; i++) {
        const t = a + i / rate - offset;
        if (cues.some((c) => t >= c.start && t < c.end)) data[i] = 0.3 * Math.sin((2 * Math.PI * 1000 * i) / rate);
        else data[i] = 0.001 * Math.sin(i * 0.37);
      }
      return { data, rate };
    },
    close() {},
  };
  return r;
}

describe('synchro auto des sous-titres externes', () => {
  it('retrouve un décalage d\'une minute (version avec « Précédemment »)', () => {
    const cues = makeCues();
    const r = findSync(speech(cues, 62.3, 60, 200), cues, { maxShift: 90, rates: SYNC_RATES });
    expect(syncTrusted(r)).toBe(true);
    expect(Math.abs(r!.offset - 62.3)).toBeLessThanOrEqual(0.2);
    expect(r!.rate).toBe(1);
  });

  it('cherche autour du calage en cours', () => {
    const cues = makeCues();
    const r = findSync(speech(cues, 41.5, 60, 150), cues, { maxShift: 3, center: 40, rates: [1] });
    expect(Math.abs(r!.offset - 41.5)).toBeLessThanOrEqual(0.15);
  });

  it('une autre version du sous-titre se juge sur le même son : la bonne colle, la mauvaise non', () => {
    const good = makeCues(60, 3);
    const other = makeCues(60, 11);
    const samples = speech(good, 2, 0, 130);
    expect(syncTrusted(findSync(samples, good, { maxShift: 90, rates: SYNC_RATES }))).toBe(true);
    const bad = findSync(samples, other, { maxShift: 90, rates: SYNC_RATES });
    expect(bad === null || bad.score < findSync(samples, good, { maxShift: 90, rates: SYNC_RATES })!.score).toBe(true);
  });

  it('mesure le son par tranches de 20 s et réutilise le cache', async () => {
    const cues = makeCues();
    const reader = fakeReader(cues, 0);
    const cache = new Map<number, LevelSample[]>();
    const a = await voiceSamples(reader, 10, 50, { cache });
    expect(reader.reads).toBe(3); // 0-20, 20-40, 40-60
    expect(a.length).toBe(600);
    await voiceSamples(reader, 20, 60, { cache });
    expect(reader.reads).toBe(3);
  });

  it('cale par le son décodé puis vérifie plus loin sans tout relire', async () => {
    const cues = makeCues(120);
    const reader = fakeReader(cues, 4.2);
    const cache = new Map<number, LevelSample[]>();
    const out = await syncFromAudio(reader, cues as never, 0, (t) => t, { cache });
    expect(syncTrusted(out!.result)).toBe(true);
    expect(Math.abs(out!.result!.offset - 4.2)).toBeLessThanOrEqual(0.2);
    // Plus loin dans le film, le décalage a bougé (scène coupée) : la vérification le retrouve autour du calage en cours.
    const later = fakeReader(cues, 7.1);
    const r = await recheckFromAudio(later, cues as never, 200, 4.2, 1, { cache: new Map() });
    expect(syncTrusted(r)).toBe(true);
    expect(Math.abs(r!.offset - 7.1)).toBeLessThanOrEqual(0.2);
  });

  it('probabilités de parole du modèle ramenées toutes les 100 ms', () => {
    // 1 s, trames de 40 ms : parole de 0,4 à 0,6 s.
    const probs = new Float32Array(25).map((_, i) => (i >= 10 && i < 15 ? 0.9 : 0.05));
    const lv = probLevels(probs, 1, 30);
    expect(lv.length).toBe(10);
    expect(lv[0]!.t).toBe(30);
    expect(lv.map((x) => x.v > 0.5)).toEqual([false, false, false, false, true, true, false, false, false, false]);
  });

  it('le détecteur du modèle remplace l\'énergie quand il est fourni (scène bruyante : musique forte, voix faible)', async () => {
    const cues = makeCues(120);
    const offset = 3.4;
    // Son : musique forte partout (l'énergie ne voit rien) ; le « modèle » répond par la vraie parole.
    const reader: AudioReader = {
      size: 1e6, duration: 600, startTime: 0,
      async read(a: number, b: number) {
        const data = new Float32Array(Math.round((b - a) * 16000));
        for (let i = 0; i < data.length; i++) data[i] = 0.4 * Math.sin((2 * Math.PI * 900 * i) / 16000);
        (data as Float32Array & { t0?: number }).t0 = a;
        return { data, rate: 16000 };
      },
      close() {},
    };
    let t0 = 0;
    const detector = async (pcm: Float32Array) => {
      const frames = Math.round(pcm.length / 640);
      const out = new Float32Array(frames);
      for (let f = 0; f < frames; f++) {
        const t = t0 + f * 0.04 - offset;
        out[f] = cues.some((c) => t >= c.start && t < c.end) ? 0.95 : 0.03;
      }
      t0 += 20;
      return out;
    };
    const energy = await syncFromAudio(reader, cues as never, 0, (t) => t, {});
    expect(syncTrusted(energy!.result)).toBe(false);
    const model = await syncFromAudio(reader, cues as never, 0, (t) => t, { detector });
    expect(syncTrusted(model!.result)).toBe(true);
    expect(Math.abs(model!.result!.offset - offset)).toBeLessThanOrEqual(0.2);
  });
});
