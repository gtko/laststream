// « Prévenir quand la VF sort » : détection d'une copie doublée, épisode suivant, passages de vérification, stockage.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkOne, dubTag, dueWatches, CHECK_EVERY_MS, firstDub, frenchDubTag, MAX_PER_RUN, nextEpisode, notAiredYet, PREDICT_EVERY_MS, predictionDue, predictionEpisodes, predictionOf, runVfChecks, type VfCheckDeps } from '../src/data/vfWatch';
import { addWatch, removeWatch, vfCalendarEvents, vfFound, vfPredictedEvents, vfWatches, watchOf, WATCH_MAX, type VfWatch } from '../src/data/vfWatchStore';
import type { Canon } from '../src/data/series';
import type { Stream } from '../src/data/stream';

const info = (languages: string[], extra: Record<string, unknown> = {}) => ({ resolution: '1080p', height: 1080, source: 'WEB', codec: 'AVC', hdr: [], languages, cached: false, score: 1, estBitrateKbps: null, ...extra });
const s = (name: string, laststream?: unknown): Stream => ({ name, ...(laststream ? { laststream } : {}) });

describe('frenchDubTag', () => {
  it('reconnaît les variantes doublées', () => {
    expect(frenchDubTag(s('Black Clover S02E08 VFF 1080p'))).toBe('VFF');
    expect(frenchDubTag(s('Show.S01E01.TRUEFRENCH.1080p.WEB'))).toBe('VF');
    expect(frenchDubTag(s('Show.S01E01.MULTi.1080p.WEB'))).toBe('MULTI');
    expect(frenchDubTag(s('x', info(['fr'], { frVariant: 'VFQ' })))).toBe('VFQ');
  });
  it('écarte VO, VOSTFR, MULTi-Subs et les replis de langue', () => {
    expect(frenchDubTag(s('Black Clover S02E08 VOSTFR 1080p'))).toBeNull();
    expect(frenchDubTag(s('[Erai-raws] Black Clover - 08 [1080p][Multiple Subtitle]'))).toBeNull();
    expect(frenchDubTag(s('[SubsPlease] Show - 08 (1080p) MULTi-Subs'))).toBeNull();
    expect(frenchDubTag(s('x', info(['fr'], { languageFallback: true })))).toBeNull();
    expect(frenchDubTag(s('x', info(['original'], { frVariant: 'VOSTFR' })))).toBeNull();
    expect(frenchDubTag(s('x', info(['fr', 'original'], { frVariant: 'VOSTFR' })))).toBeNull();
  });
  it('firstDub renvoie la première copie doublée', () => {
    expect(firstDub([s('A VOSTFR'), s('B FRENCH 1080p WEB')])).toBe('VF');
    expect(firstDub([s('A VOSTFR')])).toBeNull();
  });
});

describe('dubTag : autres langues', () => {
  it('anglais, espagnol, allemand annoncés dans le nom ; sous-titres écartés', () => {
    expect(dubTag(s('[Anime] Black Clover - 08 English Dub 1080p'), 'en')).toBe('EN');
    expect(dubTag(s('Show S01E01 1080p WEB SPANISH'), 'es')).toBe('ES');
    expect(dubTag(s('Show.S01E01.German.DL.1080p'), 'de')).toBe('DE');
    expect(dubTag(s('Show - 08 [English Sub] 1080p'), 'en')).toBeNull();
    expect(dubTag(s('Show - 08 1080p MULTi-Subs ENG'), 'en')).toBeNull();
    expect(dubTag(s('Show S01E01 VOSTFR'), 'en')).toBeNull();
    expect(dubTag(s('x', info(['en'], { languageFallback: true })), 'en')).toBeNull();
    expect(dubTag(s('x', info(['it'])), 'it')).toBe('IT');
    expect(firstDub([s('Show VOSTFR'), s('Show ITALIAN 1080p')], 'it')).toBe('IT');
  });
});

const canon: Canon = {
  source: 'tvdb',
  seasons: [
    { number: 0, name: 'Spéciaux', airDate: '', episodes: [{ season: 0, episode: 1, name: '', overview: '', airDate: '2020-01-01', still: '' }] },
    { number: 1, name: 'S1', airDate: '', episodes: [1, 2].map((episode) => ({ season: 1, episode, name: '', overview: '', airDate: '2026-01-0' + episode, still: '' })) },
    { number: 2, name: 'S2', airDate: '', episodes: [{ season: 2, episode: 1, name: '', overview: '', airDate: '2026-12-20', still: '' }] },
  ],
};

describe('épisode suivant', () => {
  it('suit l’ordre de diffusion, change de saison, s’arrête à la fin', () => {
    expect(nextEpisode(canon, 1, 1, '2026-12-08')).toEqual({ season: 1, episode: 2, aired: true });
    expect(nextEpisode(canon, 1, 2, '2026-12-08')).toEqual({ season: 2, episode: 1, aired: false });
    expect(nextEpisode(canon, 2, 1, '2026-12-08')).toBeNull();
    expect(nextEpisode(null, 3, 4, '2026-12-08')).toEqual({ season: 3, episode: 5, aired: true });
  });
  it('notAiredYet : seulement une date connue et future', () => {
    expect(notAiredYet(canon, 2, 1, '2026-12-08')).toBe(true);
    expect(notAiredYet(canon, 1, 1, '2026-12-08')).toBe(false);
    expect(notAiredYet(null, 1, 1, '2026-12-08')).toBe(false);
  });
});

const watch = (over: Partial<VfWatch> = {}): VfWatch => ({ key: 'tv:73223', title: 'Black Clover', poster: '/p.jpg', season: 1, episode: 1, series: true, addedAt: 1, ...over });
const deps = (over: Partial<VfCheckDeps> = {}): VfCheckDeps => ({
  now: () => 1_000_000_000, today: () => '2026-12-08', profile: () => 'p1', canon: async () => canon, dubOf: async () => null, onFound: () => undefined, ...over,
});

describe('checkOne', () => {
  it('pas de VF : garde l’attente et note l’heure', async () => {
    const r = await checkOne(watch(), deps());
    expect(r).toEqual({ keep: watch({ checkedAt: 1_000_000_000 }), found: null });
  });
  it('recherche qui n’aboutit pas : l’attente reste à revoir', async () => {
    expect(await checkOne(watch(), deps({ dubOf: async () => undefined }))).toEqual({ keep: watch(), found: null });
  });
  it('VF trouvée en mode série : passe à l’épisode suivant', async () => {
    const r = await checkOne(watch(), deps({ dubOf: async () => 'VFF' }));
    expect(r.found).toMatchObject({ season: 1, episode: 1, date: '2026-12-08', tag: 'VFF' });
    expect(r.found?.lang).toBeUndefined();
    expect((await checkOne(watch({ lang: 'en' }), deps({ dubOf: async () => 'EN' }))).found?.lang).toBe('en');
    expect(r.keep).toMatchObject({ season: 1, episode: 2 });
    expect(r.keep?.checkedAt).toBeUndefined();
  });
  it('épisode suivant pas encore diffusé : attendu sans recherche immédiate', async () => {
    const r = await checkOne(watch({ episode: 2 }), deps({ dubOf: async () => 'VF' }));
    expect(r.keep).toMatchObject({ season: 2, episode: 1, checkedAt: 1_000_000_000 });
  });
  it('un seul épisode, ou fin de série : l’attente s’arrête', async () => {
    expect((await checkOne(watch({ series: false }), deps({ dubOf: async () => 'VF' }))).keep).toBeNull();
    const last = await checkOne(watch({ season: 2, episode: 1 }), deps({ today: () => '2026-12-21', dubOf: async () => 'VF' }));
    expect(last.keep).toBeNull();
    expect(last.found).not.toBeNull();
  });
  it('épisode pas encore diffusé en VO : aucune recherche', async () => {
    const dubOf = vi.fn(async () => 'VF');
    const r = await checkOne(watch({ season: 2, episode: 1 }), deps({ dubOf }));
    expect(dubOf).not.toHaveBeenCalled();
    expect(r.found).toBeNull();
  });
});

describe('passages', () => {
  beforeEach(() => localStorage.clear());

  it('dueWatches : 12 h entre deux recherches, les plus anciennes d’abord', () => {
    const now = 100 * CHECK_EVERY_MS;
    const list = [watch({ key: 'tv:1', checkedAt: now - 1000 }), watch({ key: 'tv:2', checkedAt: now - CHECK_EVERY_MS }), watch({ key: 'tv:3' })];
    expect(dueWatches(list, now).map((w) => w.key)).toEqual(['tv:3', 'tv:2']);
  });

  it('runVfChecks : enregistre la VF trouvée, avance l’attente, annonce', async () => {
    addWatch('p1', watch(), 1);
    const onFound = vi.fn();
    expect(await runVfChecks(deps({ dubOf: async () => 'MULTI', onFound }))).toBe(1);
    expect(onFound).toHaveBeenCalledWith(expect.objectContaining({ key: 'tv:73223', episode: 1, tag: 'MULTI' }));
    expect(vfWatches('p1')).toEqual([expect.objectContaining({ episode: 2 })]);
    expect(vfFound('p1')).toHaveLength(1);
  });

  it('runVfChecks : au plus MAX_PER_RUN recherches, ou la seule série forcée', async () => {
    for (let i = 0; i < MAX_PER_RUN + 3; i++) addWatch('p1', watch({ key: 'tv:' + (i + 1) }), 1);
    const dubOf = vi.fn(async () => null);
    await runVfChecks(deps({ dubOf }));
    expect(dubOf).toHaveBeenCalledTimes(MAX_PER_RUN);
    dubOf.mockClear();
    await runVfChecks(deps({ dubOf }), 'tv:2');
    expect(dubOf).toHaveBeenCalledTimes(1);
  });

  it('attente retirée pendant la recherche : rien n’est réécrit', async () => {
    addWatch('p1', watch(), 1);
    const n = await runVfChecks(deps({ dubOf: async () => { removeWatch('p1', 'tv:73223'); return 'VF'; } }));
    expect(n).toBe(0);
    expect(vfWatches('p1')).toEqual([]);
    expect(vfFound('p1')).toEqual([]);
  });
});

describe('stockage', () => {
  beforeEach(() => localStorage.clear());

  it('une attente par série et par profil, liste plafonnée', () => {
    expect(addWatch('p1', watch(), 1)).toBe(true);
    expect(addWatch('p1', watch({ episode: 5 }), 2)).toBe(true);
    expect(vfWatches('p1')).toHaveLength(1);
    expect(watchOf('p1', 'tv:73223')?.episode).toBe(5);
    expect(vfWatches('p2')).toEqual([]);
    for (let i = 1; i < WATCH_MAX; i++) addWatch('p1', watch({ key: 'tv:' + i }), 1);
    expect(addWatch('p1', watch({ key: 'tv:999999' }), 1)).toBe(false);
  });

  it('entrées illisibles ignorées', () => {
    localStorage.setItem('laststream.vfwatch.p1', '{oops');
    expect(vfWatches('p1')).toEqual([]);
    localStorage.setItem('laststream.vfwatch.p1', JSON.stringify([{ key: 'movie:1', season: 1, episode: 1, title: '' }, watch()]));
    expect(vfWatches('p1')).toHaveLength(1);
  });

  it('vfCalendarEvents : sorties d’épisode dans la période, étiquette VF', () => {
    const found = [{ key: 'tv:1', title: 'T', poster: '', season: 2, episode: 8, date: '2026-12-10', tag: 'VFF' }, { key: 'tv:1', title: 'T', poster: '', season: 2, episode: 9, date: '2027-01-02', tag: 'VF' }];
    expect(vfCalendarEvents(found, '2026-12-01', '2026-12-31')).toEqual([
      { date: '2026-12-10', kind: 'episode', key: 'tv:1', title: 'T', poster: '', label: 'S2 É8 · VFF', season: 2, episode: 8, epTitle: '' },
    ]);
  });
});

describe('dates prévues (recherche web)', () => {
  const pred = (over: Record<string, unknown> = {}) => ({ at: 1_000_000_000, episodes: [{ season: 1, episode: 1, date: '2026-12-19', sure: true }], platform: 'Crunchyroll', source: 'https://x.fr', ...over });

  it('predictionDue : une fois par semaine, plus tôt si l’attente a dépassé les épisodes prédits', () => {
    const now = 1_000_000_000;
    expect(predictionDue(watch(), now)).toBe(true);
    expect(predictionDue(watch({ predicted: pred() }), now + 1000)).toBe(false);
    expect(predictionDue(watch({ predicted: pred() }), now + PREDICT_EVERY_MS)).toBe(true);
    expect(predictionDue(watch({ episode: 2, predicted: pred() }), now + 2 * 86_400_000)).toBe(true);
    expect(predictionDue(watch({ episode: 2, predicted: pred() }), now + 1000)).toBe(false);
    expect(predictionDue(watch({ episode: 2, predicted: pred({ episodes: [] }) }), now + 2 * 86_400_000)).toBe(false);
    expect(predictionDue(watch({ predicted: pred({ at: now + 5000 }) }), now)).toBe(true);
  });

  it('predictionEpisodes : l’attendu et les suivants, ou l’attendu seul sans structure', () => {
    expect(predictionEpisodes(canon, 1, 2)).toEqual([{ season: 1, episode: 2, airDate: '2026-01-02', name: '' }, { season: 2, episode: 1, airDate: '2026-12-20', name: '' }]);
    expect(predictionEpisodes(null, 3, 4)).toEqual([{ season: 3, episode: 4, airDate: '', name: '' }]);
    expect(predictionEpisodes(canon, 9, 9)).toEqual([{ season: 9, episode: 9, airDate: '', name: '' }]);
  });

  it('predictionOf : réponse du serveur vérifiée', () => {
    expect(predictionOf({ ok: true, episodes: [{ season: 1, episode: 1, date: '2026-12-19', sure: false }, { season: 1, date: 'x' }], platform: 'ADN', source: 'https://a.fr' }, 5)).toEqual({ at: 5, episodes: [{ season: 1, episode: 1, date: '2026-12-19', sure: false }], platform: 'ADN', source: 'https://a.fr' });
    expect(predictionOf({ ok: true, episodes: [{ season: 1, episode: 1, date: '2026-12-19' }], source: 'http://a.fr' }, 5)).toBeNull();
    expect(predictionOf({ ok: true, episodes: [], source: 'https://a.fr' }, 5)).toBeNull();
    expect(predictionOf({ ok: false }, 5)).toBeNull();
    expect(predictionOf(null, 5)).toBeNull();
    expect(predictionOf({ ok: true, episodes: [{ season: 1, episode: 1, date: '2026-12-19' }], source: 'https://a.fr' }, 5)?.platform).toBe('');
  });

  it('checkOne : prédiction ajoutée à l’attente gardée ; rien d’annoncé : notée pour ne pas reposer la question', async () => {
    const predict = vi.fn(async () => pred());
    const r = await checkOne(watch(), deps({ predict }));
    expect(r.keep?.predicted).toEqual(pred());
    expect(predict).toHaveBeenCalledWith(expect.objectContaining({ season: 1, episode: 1 }), canon);
    const none = await checkOne(watch(), deps({ predict: async () => null }));
    expect(none.keep?.predicted).toEqual({ at: 1_000_000_000, episodes: [], platform: '', source: '' });
    const failed = await checkOne(watch(), deps({ predict: async () => undefined }));
    expect(failed.keep?.predicted).toBeUndefined();
    const thrown = await checkOne(watch(), deps({ predict: async () => { throw new Error('x'); } }));
    expect(thrown.keep?.predicted).toBeUndefined();
  });

  it('checkOne : pas de question pour un épisode pas encore diffusé en VO, ni quand la prédiction est récente', async () => {
    const predict = vi.fn(async () => pred());
    await checkOne(watch({ season: 2, episode: 1 }), deps({ predict }));
    await checkOne(watch({ predicted: pred({ at: 1_000_000_000 - 1000 }) }), deps({ predict }));
    expect(predict).not.toHaveBeenCalled();
  });

  it('vfPredictedEvents : épisodes encore attendus, dans la période', () => {
    const w = watch({ episode: 2, predicted: pred({ episodes: [{ season: 1, episode: 1, date: '2026-12-12', sure: true }, { season: 1, episode: 2, date: '2026-12-19', sure: true }, { season: 1, episode: 3, date: '2026-12-26', sure: false }, { season: 1, episode: 4, date: '2027-01-02', sure: false }] }) });
    const label = (_w: VfWatch, p: { episode: number; sure: boolean }) => `É${p.episode}${p.sure ? '' : '?'}`;
    expect(vfPredictedEvents([w], '2026-12-01', '2026-12-31', label).map((e) => e.label)).toEqual(['É2', 'É3?']);
    expect(vfPredictedEvents([{ ...w, series: false }], '2026-12-01', '2026-12-31', label).map((e) => e.label)).toEqual(['É2']);
    expect(vfPredictedEvents([watch()], '2026-12-01', '2026-12-31', label)).toEqual([]);
  });
});
