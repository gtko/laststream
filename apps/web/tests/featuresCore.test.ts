// Tableau des fonctions (#/fonctions) : règles pures des badges (lecture, déblocage, union, avancement, pages qui comptent).
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  dayOf,
  FEATURE_GROUPS,
  FEATURE_IDS,
  FEATURES,
  isFeatureId,
  mergeBadges,
  parseBadges,
  progressOf,
  recentBadges,
  routeFeature,
  suggestFeatures,
  unlock,
  type Badges,
  type FeatureId,
} from '../src/data/featuresCore';

const id = fc.constantFrom<FeatureId>(...FEATURE_IDS);
const day = fc.date({ min: new Date('2024-01-01T00:00:00Z'), max: new Date('2030-12-31T00:00:00Z'), noInvalidDate: true }).map((d) => d.toISOString().slice(0, 10));
const badges = fc.dictionary(id, day, { maxKeys: FEATURE_IDS.length }) as fc.Arbitrary<Badges>;

describe('catalogue', () => {
  it('chaque fonction appartient à un seul groupe, sans doublon', () => {
    const all = FEATURE_GROUPS.flatMap((g) => [...FEATURES[g]]);
    expect(new Set(all).size).toBe(all.length);
    expect(FEATURE_IDS).toEqual(all);
    expect(isFeatureId('qui-ecran')).toBe(true);
    expect(isFeatureId('inconnue')).toBe(false);
    expect(isFeatureId(3)).toBe(false);
  });

  it('jour UTC d’un instant', () => {
    expect(dayOf(Date.parse('2026-12-10T23:30:00Z'))).toBe('2026-12-10');
  });
});

describe('lecture', () => {
  it('garde seulement les fonctions connues avec un jour valide, en objet ou en JSON', () => {
    expect(parseBadges({ 'qui-ecran': '2026-12-01', inconnue: '2026-12-01', forum: 'hier', clip: 3 })).toEqual({ 'qui-ecran': '2026-12-01' });
    expect(parseBadges('{"forum":"2026-12-02"}')).toEqual({ forum: '2026-12-02' });
    expect(parseBadges('{pas du json')).toEqual({});
    expect(parseBadges(null)).toEqual({});
    expect(parseBadges(['forum'])).toEqual({});
  });

  it('propriété : relire des badges écrits en JSON redonne les mêmes', () => {
    fc.assert(fc.property(badges, (b) => { expect(parseBadges(JSON.stringify(b))).toEqual(b); }));
  });
});

describe('déblocage', () => {
  it('une seule fois : le premier jour reste', () => {
    const b = unlock({}, 'clip', '2026-12-01');
    expect(b).toEqual({ clip: '2026-12-01' });
    expect(unlock(b!, 'clip', '2026-12-05')).toBeNull();
  });

  it('propriété : débloquer ajoute exactement la fonction, sans toucher aux autres', () => {
    fc.assert(fc.property(badges, id, day, (b, f, d) => {
      const next = unlock(b, f, d);
      if (b[f]) { expect(next).toBeNull(); return; }
      expect(next).toEqual({ ...b, [f]: d });
    }));
  });

  it('propriété : l’union est commutative, garde le jour le plus ancien et contient les deux', () => {
    fc.assert(fc.property(badges, badges, (a, b) => {
      const m = mergeBadges(a, b);
      expect(m).toEqual(mergeBadges(b, a));
      for (const f of FEATURE_IDS) {
        const days = [a[f], b[f]].filter((x): x is string => !!x).sort();
        expect(m[f]).toBe(days[0]);
      }
    }));
  });
});

describe('avancement', () => {
  it('compte et pourcentage sur les fonctions proposées', () => {
    expect(progressOf({ clip: '2026-12-01', forum: '2026-12-01' }, ['clip', 'karaoke', 'image'])).toEqual({ done: 1, total: 3, pct: 33 });
    expect(progressOf({}, [])).toEqual({ done: 0, total: 0, pct: 0 });
  });

  it('propriété : 0 ≤ débloquées ≤ total et pourcentage entre 0 et 100', () => {
    fc.assert(fc.property(badges, fc.uniqueArray(id), (b, ids) => {
      const p = progressOf(b, ids);
      expect(p.done).toBeGreaterThanOrEqual(0);
      expect(p.done).toBeLessThanOrEqual(p.total);
      expect(p.pct).toBeGreaterThanOrEqual(0);
      expect(p.pct).toBeLessThanOrEqual(100);
    }));
  });

  it('derniers badges : du plus récent au plus ancien, ordre du catalogue le même jour', () => {
    const b: Badges = { forum: '2026-12-01', clip: '2026-12-03', karaoke: '2026-12-03', themes: '2026-11-20' };
    expect(recentBadges(b, 3)).toEqual(['karaoke', 'clip', 'forum']);
    expect(recentBadges(b, -1)).toEqual([]);
  });

  it('propriété : derniers badges triés par jour décroissant, au plus `limit`', () => {
    fc.assert(fc.property(badges, fc.integer({ min: 0, max: 40 }), (b, n) => {
      const r = recentBadges(b, n);
      expect(r.length).toBe(Math.min(n, Object.keys(b).length));
      for (let i = 1; i < r.length; i++) expect(b[r[i - 1]!]! >= b[r[i]!]!).toBe(true);
    }));
  });
});

describe('pages qui comptent', () => {
  it('route du routeur → fonction', () => {
    expect(routeFeature('pick')).toBe('ce-soir');
    expect(routeFeature('partyjoin')).toBe('watch-party');
    expect(routeFeature('stats')).toBeNull();
    expect(routeFeature('constructor')).toBeNull();
  });
});

describe('fonctions proposées (widget de l\'accueil)', () => {
  it('jamais une fonction débloquée, sans doublon, n au plus, toutes celles qui restent au fil des jours', () => {
    fc.assert(fc.property(badges, fc.integer({ min: 0, max: 6 }), fc.integer({ min: -100_000, max: 100_000 }), (b, n, d) => {
      const got = suggestFeatures(b, FEATURE_IDS, n, d);
      const todo = FEATURE_IDS.filter((x) => !b[x]);
      expect(got.length).toBe(Math.min(n, todo.length));
      expect(new Set(got).size).toBe(got.length);
      expect(got.every((x) => !b[x])).toBe(true);
    }));
  });

  it('tourne d\'un jour à l\'autre et revient au même jour', () => {
    const a = suggestFeatures({}, FEATURE_IDS, 3, 20_000);
    expect(suggestFeatures({}, FEATURE_IDS, 3, 20_000)).toEqual(a);
    expect(suggestFeatures({}, FEATURE_IDS, 3, 20_001)).not.toEqual(a);
    const seen = new Set(Array.from({ length: FEATURE_IDS.length }, (_, d) => suggestFeatures({}, FEATURE_IDS, 3, d)).flat());
    expect(seen.size).toBe(FEATURE_IDS.length);
    expect(suggestFeatures({}, FEATURE_IDS, 0, 1)).toEqual([]);
  });
});
