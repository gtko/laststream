import { describe, expect, it } from 'vitest';
import { findSync, syncTrusted, type LevelSample } from '../src/player/subsync';

/* Réplique affichée plus longtemps qu'elle n'est dite (cas réel : un sous-titre reste à l'écran après la phrase) : le calage
 * doit faire tomber le début de la réplique sur le début de la voix, pas en avance (LAST-1742). */
const cues = (() => {
  const out: Array<{ start: number; end: number }> = [];
  let t = 4;
  for (let i = 0; i < 50; i++) {
    const len = 2.5 + ((i * 7) % 4) * 0.5;
    out.push({ start: t, end: t + len });
    t += len + 0.8 + ((i * 3) % 5) * 0.6;
  }
  return out;
})();
/** Voix seulement sur la première moitié de chaque réplique (la fin est le temps de lecture). */
const speech = (offset: number, noise = true): LevelSample[] => {
  const out: LevelSample[] = [];
  for (let t = 0; t < 320; t += 0.1) {
    const st = t - offset;
    const on = cues.some((c) => st >= c.start && st < c.start + (c.end - c.start) * 0.5);
    out.push({ t, v: (on ? 0.3 : 0.01) + (noise ? ((Math.round(t * 1000) * 7) % 5) / 500 : 0) });
  }
  return out;
};

describe('calage sur le début de la voix', () => {
  for (const off of [0, 1.3, -2.1, 37.4]) {
    it(`décalage ${off} s retrouvé à 0,15 s près (pas en avance)`, () => {
      for (const noise of [true, false]) {
        // Sans bruit, toutes les positions où la voix reste dans les répliques ont le même score : seul le début de la voix tranche.
        const r = findSync(speech(off, noise), cues, { maxShift: 90 });
        expect(syncTrusted(r)).toBe(true);
        expect(Math.abs(r!.offset - off)).toBeLessThanOrEqual(0.15);
      }
    });
  }
});
