// Couleur par personnage du karaoké (LAST-1729) : noms en tête et tirets de dialogue.
import { describe, expect, it } from 'vitest';
import { cueTurns, speakerSlots } from '../src/karaoke/speakers';
import { createSmoothClock } from '../src/karaoke/view';

describe('speakers', () => {
  it('tirets de dialogue : un tour de parole par tiret', () => {
    expect(cueTurns('- Tu viens ?\n- Non.').map((x) => x.turn)).toEqual([0, 0, 0, 0, 1, 1]);
    expect(cueTurns('-Tu viens ? -Non.').map((x) => x.turn)).toEqual([0, 0, 0, 1]);
    expect(cueTurns('Un vingt-deux.').map((x) => x.turn)).toEqual([0, 0]);
  });
  it('noms en capitales : même couleur tout le film', () => {
    const s = speakerSlots(['MARC : Salut.', 'JEAN-PAUL: Bonjour Marc.', 'MARC: Ça va ?', 'Bon : on y va.']);
    expect(Array.from(s[0]!)).toEqual([0, 0, 0]);
    expect(Array.from(s[1]!)).toEqual([1, 1, 1]);
    expect(Array.from(s[2]!)).toEqual([0, 0, 0, 0]);
    expect(Array.from(s[3]!)).toEqual([0, 0, 0, 0, 0]);
  });
  it('tirets avec noms', () => {
    const s = speakerSlots(['- LÉA : Viens ! - MARC : Non.', '- LÉA : Si.']);
    expect(Array.from(s[0]!)).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1]);
    expect(Array.from(s[1]!)).toEqual([0, 0, 0, 0]);
  });
});

describe('horloge lissée', () => {
  it('avance entre deux heures du lecteur, sans petit recul', () => {
    const c = createSmoothClock();
    expect(c(10, true, 0)).toBe(10);
    expect(c(10, true, 200)).toBeCloseTo(10.2);
    expect(c(10.1, true, 210)).toBeCloseTo(10.2);
    expect(c(10.1, true, 1500)).toBeCloseTo(10.6);
    expect(c(5, true, 1600)).toBe(5);
    expect(c(5, false, 3000)).toBe(5);
  });
});
