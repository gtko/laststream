// Source « Recommandée » équilibrée (retour du 16/12) : une 4K légère (WEB-DL HEVC de quelques Go) plutôt que le REMUX
// 4K de 70 Go que le score du serveur met en tête. REMUX et images disque restent choisissables à la main.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Stream } from '../src/data/stream';
import { toSourceViews } from '../src/sources/info';
import { BALANCED_MAX_KBPS, balancedPool, isBalancedView, isDiscView, recommend } from '../src/sources/rank';

const mk = (over: Record<string, unknown> = {}, top: Record<string, unknown> = {}): Stream => ({
  url: 'https://x/play/abc',
  laststream: {
    resolution: '2160p', height: 2160, source: 'WEB-DL', codec: 'HEVC', hdr: [], languages: ['fr'], cached: true, score: 50,
    estBitrateKbps: 15000, ...over,
  },
  ...top,
});

describe('recommandation équilibrée', () => {
  it('le REMUX 4K de 70 Go cède la place au WEB-DL 4K HEVC', () => {
    const views = toSourceViews([
      mk({ source: 'BluRay REMUX', score: 99, estBitrateKbps: 78000 }, { behaviorHints: { filename: 'Film.2160p.BluRay.REMUX.HDR.mkv' } }),
      mk({ source: 'WEB-DL', score: 90, estBitrateKbps: 15000 }, { behaviorHints: { filename: 'Film.2160p.WEB-DL.HEVC.mkv' } }),
      mk({ resolution: '1080p', height: 1080, score: 70, estBitrateKbps: 6000 }),
    ]);
    expect(recommend(views, null, 'fr')!.view.index).toBe(1);
    expect(recommend(views, null, 'fr', { preferDirect: true })!.view.index).toBe(1);
  });

  it('images disque reconnues', () => {
    const [iso, bd, web] = toSourceViews([
      mk({ source: 'BluRay' }, { behaviorHints: { filename: 'Film.2019.iso' } }),
      mk({ source: 'COMPLETE UHD BLURAY' }),
      mk({ source: 'WEB-DL' }, { behaviorHints: { filename: 'Film.2160p.WEB-DL.x265.mkv' } }),
    ]);
    expect(isDiscView(iso!)).toBe(true);
    expect(isDiscView(bd!)).toBe(true);
    expect(isDiscView(web!)).toBe(false);
  });

  it('seules des sources lourdes : la meilleure reste proposée', () => {
    const views = toSourceViews([mk({ source: 'REMUX', estBitrateKbps: 70000 })]);
    expect(recommend(views, null, 'fr')!.view.index).toBe(0);
  });

  it('la langue passe avant : une VF lourde plutôt qu’une VO légère', () => {
    const views = toSourceViews([
      mk({ source: 'REMUX', estBitrateKbps: 70000, languages: ['fr'] }),
      mk({ source: 'WEB-DL', languages: ['en'] }),
    ]);
    expect(recommend(views, null, 'fr')!.view.index).toBe(0);
  });

  it('propriétés : sous-ensemble, et jamais de lourde quand une légère dans la langue existe', () => {
    const arbStream = fc.record({
      source: fc.constantFrom('REMUX', 'WEB-DL', 'BluRay', 'WEBRip', 'ISO'),
      estBitrateKbps: fc.option(fc.integer({ min: 500, max: 90000 }), { nil: null }),
      languages: fc.constantFrom(['fr'], ['en'], ['multi']),
      score: fc.integer({ min: 0, max: 100 }),
    }).map((o) => mk(o));
    fc.assert(fc.property(fc.array(arbStream, { maxLength: 12 }), (list) => {
      const views = toSourceViews(list);
      const langOk = (v: (typeof views)[number]) => !!v.info && v.info.languages.includes('fr');
      const pool = balancedPool(views, langOk);
      expect(pool.every((v) => views.includes(v))).toBe(true);
      if (views.length) expect(pool.length).toBeGreaterThan(0);
      if (views.some((v) => isBalancedView(v) && langOk(v))) {
        expect(pool.every((v) => isBalancedView(v))).toBe(true);
        expect(pool.every((v) => !isDiscView(v) && (v.bitrateKbps === null || v.bitrateKbps <= BALANCED_MAX_KBPS))).toBe(true);
      }
    }), { seed: 20261216, numRuns: 300 });
  });
});
