// @vitest-environment node
// Débit, temps restant et graphe de l'écran Téléchargements (LAST-1697) : fonctions pures.
import { describe, expect, it } from 'vitest';
import { etaSeconds, formatDuration, formatSpeed, GRAPH_POINTS, graphPaths, SpeedMeter } from '../../src/downloads/speed';

const MB = 1024 * 1024;

describe('SpeedMeter', () => {
  it('débit lissé par téléchargement, total et pic ; un téléchargement arrêté repart de zéro', () => {
    const m = new SpeedMeter();
    m.sample(new Map([['a', 0]]), 0);
    expect(m.rate('a')).toBeNull();
    m.sample(new Map([['a', 2 * MB]]), 1000);
    m.sample(new Map([['a', 6 * MB]]), 2000);
    expect(m.rate('a')).toBe(3 * MB);
    expect(m.current()).toBe(3 * MB);
    expect(m.peak()).toBe(3 * MB);
    m.sample(new Map(), 3000);
    expect(m.rate('a')).toBeNull();
    expect(m.current()).toBe(0);
    m.sample(new Map([['a', 6 * MB]]), 4000);
    expect(m.current()).toBe(0);
  });

  it('octets en baisse (fichier relancé) : pas de débit négatif ; historique borné à une minute', () => {
    const m = new SpeedMeter();
    m.sample(new Map([['a', 10 * MB]]), 0);
    m.sample(new Map([['a', MB]]), 1000);
    expect(m.current()).toBe(0);
    expect(m.rate('a')).toBeNull();
    for (let i = 2; i < 100; i++) m.sample(new Map([['a', i * MB]]), i * 1000);
    expect(m.history).toHaveLength(GRAPH_POINTS);
    // Fenêtre de 10 s : le débit reflète les dernières mesures.
    expect(m.rate('a')).toBe(MB);
  });
});

describe('courbe de débit', () => {
  it('octets reçus par morceaux : courbe lisse au débit moyen, pas de pics suivis de zéros', () => {
    const m = new SpeedMeter();
    // 8 Mo toutes les 2 s, rien entre deux : 4 Mo/s en moyenne.
    for (let s = 0; s <= 40; s++) m.sample(new Map([['a', Math.floor(s / 2) * 8 * MB]]), s * 1000);
    const steady = m.history.slice(-20);
    for (const v of steady) {
      expect(v).toBeGreaterThan(3.3 * MB);
      expect(v).toBeLessThan(4.7 * MB);
    }
    expect(m.peak()).toBeLessThan(5 * MB);
    expect(m.current()).toBeGreaterThan(3 * MB);
  });

  it('deux téléchargements : la courbe additionne leurs débits', () => {
    const m = new SpeedMeter();
    for (let s = 0; s <= 12; s++) m.sample(new Map([['a', s * MB], ['b', s * 2 * MB]]), s * 1000);
    expect(m.current()).toBe(3 * MB);
  });
});

describe('formatage', () => {
  it('formatSpeed', () => {
    expect(formatSpeed(0)).toBe('0 o/s');
    expect(formatSpeed(512)).toBe('512 o/s');
    expect(formatSpeed(1.5 * MB)).toBe('1,5 Mo/s');
    expect(formatSpeed(120 * MB)).toBe('120 Mo/s');
  });

  it('etaSeconds et formatDuration', () => {
    expect(etaSeconds(0, undefined, MB)).toBeNull();
    expect(etaSeconds(0, 10 * MB, null)).toBeNull();
    expect(etaSeconds(4 * MB, 10 * MB, MB)).toBe(6);
    expect(formatDuration(35)).toBe('35 s');
    expect(formatDuration(250)).toBe('4 min 10 s');
    expect(formatDuration(900)).toBe('15 min');
    expect(formatDuration(4320)).toBe('1 h 12 min');
    expect(formatDuration(7200)).toBe('2 h');
    expect(formatDuration(400 * 3600)).toBe('plus de 99 h');
  });

  it('graphPaths cale la série à droite et ferme la surface', () => {
    expect(graphPaths([], 300, 96).line).toBe('');
    const g = graphPaths([0, 2 * MB], 300, 96);
    expect(g.max).toBe(2 * MB);
    expect(g.line.startsWith('M')).toBe(true);
    expect(g.line.endsWith('300.0,2.0')).toBe(true);
    expect(g.area.endsWith('Z')).toBe(true);
  });
});
