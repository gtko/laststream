import { describe, expect, it } from 'vitest';
import { clockAt, endsAt, isLate, nextMidnight, playerEndPoint, playerEndsAt, seriesPlan } from '../src/data/endTime';
import { realCreditsStart } from '../src/player/skip';

/** Instant local (fuseau de la machine de test) : les calculs suivent l'heure de l'appareil. */
const at = (h: number, m = 0, day = 1) => new Date(2026, 11, day, h, m, 0, 0).getTime();

describe('heure de fin (LAST-1703)', () => {
  it('formate l’heure en français et dans la langue', () => {
    expect(clockAt(at(23, 52), 'fr')).toBe('23 h 52');
    expect(clockAt(at(0, 5), 'fr-CA')).toBe('0 h 05');
    expect(clockAt(at(23, 52), 'en-US')).toMatch(/11:52\sPM/);
    expect(clockAt(at(23, 52), 'de')).toBe('23:52');
    // Arrondi à la minute la plus proche.
    expect(clockAt(at(23, 51) + 40_000, 'fr')).toBe('23 h 52');
  });

  it('tient compte de la vitesse de lecture', () => {
    expect(endsAt(at(22), 3600)).toBe(at(23));
    expect(endsAt(at(22), 3600, 2)).toBe(at(22, 30));
    expect(endsAt(at(22), 3600, 0)).toBe(at(23));
  });

  it('s’arrête au début du générique quand il est repéré', () => {
    expect(playerEndPoint(100, 5400, 4800)).toBe(4800);
    expect(playerEndPoint(4900, 5400, 4800)).toBe(5400);
    expect(playerEndPoint(100, 5400, null)).toBe(5400);
    expect(playerEndsAt(at(22), 600, 5400, 4800)).toBe(at(23, 10));
    expect(playerEndsAt(at(22), 0, 5400, null, 1.5)).toBe(at(23));
  });

  it('ne dit rien pour un direct ou une durée inconnue', () => {
    expect(playerEndsAt(at(22), 0, 0, null)).toBeNull();
    expect(playerEndsAt(at(22), 0, Infinity, null)).toBeNull();
    expect(playerEndsAt(at(22), 0, 30, null)).toBeNull();
  });

  it('ignore le repli « 25 dernières secondes » du générique', () => {
    expect(realCreditsStart([], 3000)).toBeNull();
    expect(realCreditsStart([{ kind: 'credits', start: 2900, end: 3000 }], 3000)).toBe(2900);
    expect(realCreditsStart([{ kind: 'credits', start: 2900, end: 3000, inferred: true }], 3000)).toBeNull();
  });

  it('compte les épisodes avant minuit et la fin de saison', () => {
    const plan = seriesPlan(at(21, 30), [45 * 60, 45 * 60, 45 * 60, 45 * 60]);
    expect(plan?.beforeMidnight).toBe(3); // 22 h 15, 23 h 00, 23 h 45 ; le 4e finirait à 0 h 30
    expect(plan?.total).toBe(4);
    expect(plan?.seasonEndsAt).toBe(at(0, 30, 2));
    // Premier épisode entamé : seul le reste compte.
    expect(seriesPlan(at(21, 30), [45 * 60], 30 * 60)?.seasonEndsAt).toBe(at(21, 45));
    // Durées inconnues ignorées, rien à voir : null.
    expect(seriesPlan(at(21), [0, 0])).toBeNull();
  });

  it('ne propose « avant minuit » que le soir', () => {
    expect(seriesPlan(at(14), [2700])?.beforeMidnight).toBeNull();
    expect(seriesPlan(at(1), [2700])?.beforeMidnight).toBeNull();
    expect(seriesPlan(at(23, 50), [2700])?.beforeMidnight).toBe(0);
    expect(nextMidnight(at(23, 50))).toBe(at(0, 0, 2));
  });

  it('rappelle seulement tard le soir', () => {
    expect(isLate(at(21), at(22))).toBe(false);
    expect(isLate(at(22, 30), at(23, 30))).toBe(false);
    expect(isLate(at(22, 30), at(0, 15, 2))).toBe(true); // finirait après minuit
    expect(isLate(at(23), at(23, 45))).toBe(true);
    expect(isLate(at(2, 0, 2), at(2, 45, 2))).toBe(true);
    expect(isLate(at(6, 0, 2), at(6, 45, 2))).toBe(false);
  });
});
