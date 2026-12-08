// Concept 9 — tests de propriétés (fast-check) sur le cœur pur d'analyse des noms de release.
// Chaque propriété est vérifiée sur des centaines d'entrées générées ; la graine est fixe : un échec se rejoue à l'identique.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { bitrateMbps } from '../src/engine/filter.js';
import { parseRelease } from '../src/parse/index.js';
import { extractInfoHash, parseEpisode, parseSeeders, parseSize } from '../src/parse/meta.js';

const RUNS = { numRuns: 500, seed: 20261208 };
const FACTORS = { K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 } as const;
const hex40 = fc.stringMatching(/^[0-9a-f]{40}$/);
const noise = fc.string({ maxLength: 40 }).map((s) => s.replace(/[0-9A-Za-z]/g, ' '));

describe('parseSize (propriétés)', () => {
  it('lit toute taille « <nombre> <unité>B » en octets base 1024', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 99_999 }), fc.integer({ min: 0, max: 99 }), fc.constantFrom('K', 'M', 'G', 'T'), fc.constantFrom('B', 'iB', 'o'), (int, dec, unit, suffix) => {
        const value = Number(`${int}.${String(dec).padStart(2, '0')}`);
        expect(parseSize(`taille ${int}.${String(dec).padStart(2, '0')} ${unit}${suffix} fin`)).toBe(Math.round(value * FACTORS[unit]));
      }),
      RUNS,
    );
  });

  it('ne renvoie jamais une taille négative, nulle ou non entière', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 80 }), (text) => {
        const size = parseSize(text);
        if (size !== undefined) expect(Number.isInteger(size) && size > 0).toBe(true);
      }),
      RUNS,
    );
  });
});

describe('extractInfoHash (propriétés)', () => {
  it('retrouve un hash hexadécimal isolé, en minuscules, quelle que soit sa casse', () => {
    fc.assert(
      fc.property(hex40, fc.boolean(), noise, noise, (hash, upper, before, after) => {
        const text = `${before} ${upper ? hash.toUpperCase() : hash} ${after}`;
        expect(extractInfoHash(text)).toBe(hash);
      }),
      RUNS,
    );
  });

  it('lit le hash d’un magnet hexadécimal', () => {
    fc.assert(fc.property(hex40, (hash) => {
      expect(extractInfoHash(`magnet:?xt=urn:btih:${hash}&dn=x`)).toBe(hash);
    }), RUNS);
  });

  it('renvoie toujours 40 caractères hexadécimaux minuscules ou rien', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 120 }), (text) => {
        const hash = extractInfoHash(text);
        if (hash !== undefined) expect(hash).toMatch(/^[0-9a-f]{40}$/);
      }),
      RUNS,
    );
  });
});

describe('parseEpisode et parseSeeders (propriétés)', () => {
  it('lit SxxEyy pour toute saison et tout épisode', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 999 }), fc.integer({ min: 0, max: 9999 }), fc.boolean(), (season, episode, pad) => {
        const s = pad ? String(season).padStart(2, '0') : String(season);
        const e = pad ? String(episode).padStart(2, '0') : String(episode);
        expect(parseEpisode(`Serie.S${s}E${e}.1080p`)).toEqual({ season, episode });
      }),
      RUNS,
    );
  });

  it('lit « Seeders: n » pour tout n', () => {
    fc.assert(fc.property(fc.nat({ max: 1_000_000 }), (n) => {
      expect(parseSeeders(`x Seeders: ${n} y`)).toBe(n);
    }), RUNS);
  });
});

describe('parseRelease (propriétés)', () => {
  it('est totale et déterministe : ne lève jamais, même entrée → même résultat', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), (text) => {
        expect(parseRelease(text)).toEqual(parseRelease(text));
      }),
      RUNS,
    );
  });
});

describe('bitrateMbps (propriétés)', () => {
  it('est proportionnel à la taille et inversement proportionnel à la durée', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 2 ** 40 }), fc.integer({ min: 1, max: 100_000 }), (size, seconds) => {
        const rate = bitrateMbps(size, seconds);
        expect(rate).toBeCloseTo((size * 8) / seconds / 1_000_000, 6);
        expect(bitrateMbps(size * 2, seconds)).toBeCloseTo(rate! * 2, 6);
      }),
      RUNS,
    );
  });

  it('renvoie undefined pour une durée nulle, négative ou inconnue', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1 }), fc.oneof(fc.constant(undefined), fc.integer({ max: 0 })), (size, seconds) => {
        expect(bitrateMbps(size, seconds)).toBeUndefined();
      }),
      RUNS,
    );
  });
});
