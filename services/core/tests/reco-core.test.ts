import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { confidence, explorePositions, prng, rankCandidates, type RankSignals, strongestMatch } from '../src/user/reco/rank-core.js';
import {
  accumulate,
  blend,
  contextVector,
  cosine,
  decay,
  dot,
  featureVector,
  HALF_LIFE_MS,
  hourBucket,
  MAX_FEATURES,
  norm,
  prune,
  signalWeight,
  topFeatures,
  typeOfItem,
  type Vec,
} from '../src/user/reco/taste-core.js';

/** Algorithme de recommandation : goût par profil et classement (cœur pur). */

const vecArb = fc.dictionary(
  fc.stringMatching(/^[gpk]:\d{1,3}$/),
  fc.double({ min: -5, max: 5, noNaN: true }),
  { maxKeys: 40, size: 'max' },
);
const featuresArb = fc.record(
  {
    g: fc.array(fc.integer({ min: 1, max: 99 }), { maxLength: 8 }),
    l: fc.constantFrom('en', 'fr', 'ja'),
    y: fc.integer({ min: 1900, max: 2030 }),
    p: fc.array(fc.integer({ min: 1, max: 9999 }), { maxLength: 8 }),
    k: fc.array(fc.integer({ min: 1, max: 9999 }), { maxLength: 12 }),
  },
  { requiredKeys: [] },
);

const empty = (over: Partial<RankSignals> = {}): RankSignals => ({
  taste: {},
  signals: 0,
  ctx: {},
  cf: {},
  pop: {},
  fatigue: {},
  seen: new Set(),
  rejected: new Set(),
  ...over,
});

describe('traits et goût (propriétés)', () => {
  it('un vecteur de traits est normé à 1', () => {
    fc.assert(
      fc.property(fc.boolean(), featuresArb, (tv, f) => {
        const v = featureVector(tv ? 'tv:1' : 'movie:1', f);
        expect(norm(v)).toBeCloseTo(1, 9);
      }),
    );
  });

  it('le cosinus reste dans [−1, 1] et est symétrique', () => {
    fc.assert(
      fc.property(vecArb, vecArb, (a, b) => {
        const c = cosine(a, b);
        expect(c).toBeGreaterThanOrEqual(-1);
        expect(c).toBeLessThanOrEqual(1);
        expect(c).toBeCloseTo(cosine(b, a), 9);
        expect(dot(a, b)).toBeCloseTo(dot(b, a), 9);
      }),
    );
  });

  it("l'effacement dans le temps ne fait que réduire les poids, de moitié à chaque demi-vie", () => {
    fc.assert(
      fc.property(vecArb, fc.integer({ min: 0, max: 10 * HALF_LIFE_MS }), (v, dt) => {
        const d = decay(v, dt);
        expect(norm(d)).toBeLessThanOrEqual(norm(v) + 1e-9);
        expect(norm(decay(v, HALF_LIFE_MS))).toBeCloseTo(norm(v) / 2, 6);
      }),
    );
  });

  it('accumuler garde au plus MAX_FEATURES traits, sans poids négligeable', () => {
    fc.assert(
      fc.property(vecArb, featuresArb, fc.double({ min: -3, max: 3, noNaN: true }), (taste, f, w) => {
        const out = accumulate(taste, featureVector('movie:1', f), w);
        expect(Object.keys(out).length).toBeLessThanOrEqual(MAX_FEATURES);
        for (const value of Object.values(out)) expect(Math.abs(value)).toBeGreaterThanOrEqual(1e-3);
      }),
    );
  });

  it('un signal positif rapproche le goût du titre, un négatif l’en éloigne', () => {
    fc.assert(
      fc.property(featuresArb, (f) => {
        const feats = featureVector('movie:1', f);
        const liked = accumulate({}, feats, 2);
        const hated = accumulate({}, feats, -2);
        expect(cosine(liked, feats)).toBeGreaterThan(0.99);
        expect(cosine(hated, feats)).toBeLessThan(-0.99);
      }),
    );
  });

  it('le mélange de goûts donne le même poids à chaque personne', () => {
    fc.assert(
      fc.property(vecArb, fc.double({ min: 0.1, max: 100, noNaN: true }), (v, k) => {
        // Valeurs proches du plus petit double (ex. 1e-161) : leurs carrés sous-débordent, la précision se perd (CI du 2026-12-10).
        if (norm(v) < 1e-100) return;
        const mixed = blend([v, Object.fromEntries(Object.entries(v).map(([key, w]) => [key, w * k]))]);
        expect(cosine(mixed, v)).toBeCloseTo(1, 6);
      }),
    );
  });
});

describe('classement (propriétés)', () => {
  const candArb = fc.uniqueArray(fc.integer({ min: 1, max: 500 }), { minLength: 1, maxLength: 40, size: 'max' });

  it('le classement est une permutation des candidats non rejetés, déterministe pour une graine', () => {
    fc.assert(
      fc.property(candArb, vecArb, fc.integer(), fc.integer({ min: 0, max: 60 }), (ids, taste, seed, signals) => {
        const cands = ids.map((id) => ({ item: `movie:${id}`, features: featureVector(`movie:${id}`, { g: [id % 7] }) }));
        const rejected = new Set(cands.filter((_, i) => i % 5 === 4).map((c) => c.item));
        const s = empty({ taste, signals, rejected });
        const ranked = rankCandidates(cands, s, seed);
        const expected = cands.map((c) => c.item).filter((item) => !rejected.has(item));
        expect(ranked.map((r) => r.item).sort()).toEqual([...expected].sort());
        expect(rankCandidates(cands, s, seed)).toEqual(ranked);
      }),
    );
  });

  it("l'exploration ne prend jamais les deux premières places et reste sous 15 %", () => {
    fc.assert(
      fc.property(candArb, fc.integer(), (ids, seed) => {
        const cands = ids.map((id) => ({ item: `tv:${id}`, features: featureVector(`tv:${id}`, { g: [id % 3] }) }));
        const ranked = rankCandidates(cands, empty({ taste: { 'g:1': 1 }, signals: 40 }), seed);
        ranked.slice(0, 2).forEach((r) => expect(r.explore).toBe(false));
        expect(ranked.filter((r) => r.explore).length).toBeLessThanOrEqual(Math.floor(cands.length * 0.15));
      }),
    );
  });

  it('les places d’exploration sont distinctes et dans la liste', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 300 }), fc.double({ min: 0, max: 0.5, noNaN: true }), (n, rate) => {
        const pos = explorePositions(n, rate);
        expect(new Set(pos).size).toBe(pos.length);
        pos.forEach((p) => {
          expect(p).toBeGreaterThanOrEqual(2);
          expect(p).toBeLessThan(n);
        });
      }),
    );
  });

  it('le générateur reste dans [0, 1)', () => {
    fc.assert(
      fc.property(fc.integer(), (seed) => {
        const r = prng(seed);
        for (let i = 0; i < 20; i += 1) {
          const x = r();
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThan(1);
        }
      }),
    );
  });
});

describe('traits et goût (exemples)', () => {
  it('signaux : poids fixes, arrêt selon la part regardée', () => {
    expect(signalWeight('finish', null)).toBe(2);
    expect(signalWeight('hide', null)).toBeLessThan(0);
    expect(signalWeight('stop', 0.05)).toBe(-0.7);
    expect(signalWeight('stop', 0.6)).toBe(0.6);
    expect(signalWeight('stop', 4)).toBe(1);
    expect(signalWeight('stop', null)).toBe(-0.7);
    expect(signalWeight('stop', Number.NaN)).toBe(-0.7);
  });

  it('type, tranche horaire et contexte', () => {
    expect(typeOfItem('tv:1')).toBe('tv');
    expect(typeOfItem('movie:1')).toBe('movie');
    expect([7, 13, 20, 23, 3].map(hourBucket)).toEqual(['morning', 'afternoon', 'evening', 'night', 'night']);
    expect(contextVector('tv:1', { hour: 21, device: 'tv' })).toEqual({ 'x:evening|tv': 0.25, 'x:tv|tv': 0.25 });
    expect(contextVector('movie:1', { hour: 30, device: '' })).toEqual({});
    expect(contextVector('movie:1', {})).toEqual({});
  });

  it('traits : familles et décennie', () => {
    const v = featureVector('movie:1', { g: [28, 12], l: 'en', y: 1994, c: ['US'], p: [5], k: [9] });
    expect(Object.keys(v).sort()).toEqual(['c:US', 'd:1990', 'g:12', 'g:28', 'k:9', 'l:en', 'p:5', 't:movie']);
    expect(featureVector('movie:1', { l: '' })).toEqual({ 't:movie': 1 });
  });

  it('effacement : un Δt négatif ne change rien', () => {
    expect(decay({ a: 1 }, -5)).toEqual({ a: 1 });
  });

  it('élagage : garde les plus forts, ordre stable', () => {
    expect(prune({ a: 1, b: -3, c: 2, d: 0.0001 }, 2)).toEqual({ b: -3, c: 2 });
    expect(prune({ b: 1, a: 1 }, 1)).toEqual({ a: 1 });
  });

  it('cosinus nul pour un vecteur vide, mélange vide', () => {
    expect(cosine({}, { a: 1 })).toBe(0);
    expect(blend([{}, {}])).toEqual({});
  });

  it('traits les plus aimés et les plus rejetés', () => {
    const v: Vec = { 'g:1': 2, 'g:2': 3, 'g:3': -1, 'g:4': -4, 'g:5': 2 };
    const { liked, disliked } = topFeatures(v, 2);
    expect(liked.map((f) => f.key)).toEqual(['g:2', 'g:1']);
    expect(disliked.map((f) => f.key)).toEqual(['g:4', 'g:3']);
  });
});

describe('classement (exemples)', () => {
  const action = { item: 'movie:1', features: featureVector('movie:1', { g: [28] }) };
  const comedy = { item: 'movie:2', features: featureVector('movie:2', { g: [35] }) };
  const drama = { item: 'movie:3', features: featureVector('movie:3', { g: [18] }) };

  it('sans goût, l’ordre d’origine est gardé', () => {
    expect(rankCandidates([action, comedy, drama], empty(), 1).map((r) => r.item)).toEqual(['movie:1', 'movie:2', 'movie:3']);
  });

  it('un goût sûr fait remonter le titre proche, avec sa raison', () => {
    const ranked = rankCandidates([action, comedy, drama], empty({ taste: { 'g:18': 3 }, signals: 40 }), 1);
    expect(ranked[0]).toMatchObject({ item: 'movie:3', explore: false, why: { kind: 'feature', key: 'g:18' } });
  });

  it('collaboratif, popularité, lassitude, vus et rejetés', () => {
    const s = empty({ signals: 40, cf: { 'movie:3': 1 }, pop: { 'movie:2': 5 }, fatigue: { 'movie:1': 9 }, seen: new Set(['movie:2']) });
    const ranked = rankCandidates([action, comedy, drama], s, 1);
    expect(ranked.map((r) => r.item)).toEqual(['movie:3', 'movie:1', 'movie:2']);
    expect(ranked[0]!.why).toEqual({ kind: 'cf' });
    expect(rankCandidates([comedy], empty({ pop: { 'movie:2': 3 } }), 1)[0]!.why).toEqual({ kind: 'popular' });
    expect(rankCandidates([action, comedy], empty({ rejected: new Set(['movie:1']) }), 1).map((r) => r.item)).toEqual(['movie:2']);
  });

  it('exploration : un titre de la moitié basse prend une place marquée', () => {
    const cands = Array.from({ length: 20 }, (_, i) => ({ item: `movie:${i + 1}`, features: featureVector(`movie:${i + 1}`, { g: [i] }) }));
    const ranked = rankCandidates(cands, empty({ taste: { 'g:0': 5 }, signals: 40 }), 42);
    const explored = ranked.filter((r) => r.explore);
    expect(explored).toHaveLength(3);
    explored.forEach((r) => expect(r.why).toEqual({ kind: 'explore' }));
    expect(rankCandidates(cands, empty(), 42, 0).some((r) => r.explore)).toBe(false);
  });

  it('confiance et trait le plus fort', () => {
    expect([0, 15, 30, 90].map(confidence)).toEqual([0, 0.5, 1, 1]);
    expect(strongestMatch({ 'g:1': 1, 't:movie': 9 }, { 'g:1': 0.5, 't:movie': 1 })).toBe('g:1');
    expect(strongestMatch({ 'g:1': -1 }, { 'g:1': 1 })).toBeNull();
  });
});
