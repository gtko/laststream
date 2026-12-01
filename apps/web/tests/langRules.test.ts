import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LANG_PREFS, dubOnlyOf, getLangPrefs, normalizeLangPrefs, setLangPrefs, clearDubOnly,
  type LangPrefs,
} from '../src/data/langPrefs';
import { genrePresetOf, genrePresetPrefs, setGenrePreset } from '../src/data/langRules';
import { langKindsOf, resolveTitleLangPrefs } from '../src/data/langResolve';
import { sourceLangFor } from '../src/sources/load';
import { pickTracks } from '../src/player/langPolicy';
import { forgetAllMemory, getMemory, memorySnapshot, remember, rememberedCount } from '../src/player/memory';
import { applyPrefs, snapshotPrefs } from '../src/data/prefsSync';
import { setActiveProfile, setSession } from '../src/data/session';
import { trackLang, type AudioTrack, type SubtitleTrack } from '../src/player/tracks';

const a = (id: string, lang: string): AudioTrack => ({ id, lang: trackLang(lang), title: '', codec: 'eac3', channels: 6, selected: false, label: id });
const s = (id: string, lang: string, over: Partial<SubtitleTrack> = {}): SubtitleTrack => ({
  id, lang: trackLang(lang), title: '', codec: 'subrip', forced: false, origin: 'embedded', renderable: true, selected: false, label: id, ...over,
});
const prefs = (over: Partial<LangPrefs> = {}): LangPrefs => ({ ...DEFAULT_LANG_PREFS, ...over });
const withRule = (kind: 'anime' | 'cartoon' | 'docs' | 'series', preset: 'dub' | 'vost' | 'vo', over: Partial<LangPrefs> = {}): LangPrefs =>
  prefs({ ...over, [kind]: genrePresetPrefs(preset, DEFAULT_LANG_PREFS[kind]) });

describe('genres d’un titre', () => {
  it('anime, dessin animé, documentaire, série, du plus précis au plus large', () => {
    expect(langKindsOf({ genreIds: [16], originalLanguage: 'ja', type: 'tv' })).toEqual(['anime', 'series']);
    expect(langKindsOf({ genreIds: [16, 10751], originalLanguage: 'en', type: 'movie' })).toEqual(['cartoon']);
    expect(langKindsOf({ genreIds: [10762], originalLanguage: 'fr', type: 'tv' })).toEqual(['cartoon', 'series']);
    expect(langKindsOf({ genreIds: [99], type: 'tv' })).toEqual(['docs', 'series']);
    expect(langKindsOf({ genreIds: [18], type: 'movie' })).toEqual([]);
    expect(langKindsOf(null)).toEqual([]);
  });
});

describe('choix simples par genre', () => {
  it('chaque choix se relit tel quel', () => {
    for (const p of ['dub', 'vost', 'vo'] as const) expect(genrePresetOf(genrePresetPrefs(p, DEFAULT_LANG_PREFS.series), prefs())).toBe(p);
    expect(genrePresetOf(DEFAULT_LANG_PREFS.series, prefs())).toBe('same');
  });
  it('anciens réglages Anime : japonais + sous-titres français = VOSTFR, réglage inhabituel = personnalisé', () => {
    expect(genrePresetOf({ on: true, audio: 'ja', subs: 'fr', ifForeign: true }, prefs())).toBe('vost');
    expect(genrePresetOf({ on: true, audio: 'fr', subs: 'forced', ifForeign: true }, prefs())).toBe('dub');
    expect(genrePresetOf({ on: true, audio: 'en', subs: 'fr', ifForeign: false }, prefs())).toBe('custom');
  });
  it('les règles survivent à la normalisation (synchronisation du compte)', () => {
    const lp = withRule('cartoon', 'dub', { docs: genrePresetPrefs('vost', DEFAULT_LANG_PREFS.docs), dubOnly: false });
    expect(normalizeLangPrefs(JSON.parse(JSON.stringify(lp)))).toEqual(lp);
    expect(normalizeLangPrefs({ series: { on: 'oui', audio: 'klingon' } }).series).toEqual(DEFAULT_LANG_PREFS.series);
  });
});

describe('réglages effectifs d’un titre', () => {
  it('profil enfant : toujours dans ma langue, sans VO en secours, langues retenues ignorées', () => {
    const lp = withRule('anime', 'vost');
    expect(dubOnlyOf(lp, true)).toBe(true);
    const r = resolveTitleLangPrefs(lp, { kinds: ['anime'], kid: true, rememberedAudio: 'ja' });
    expect(r).toMatchObject({ audio: 'fr', audio2: 'none', origin: 'dub-only', useMemory: false });
    expect(r.sourceAudio).toBeUndefined();
    expect(sourceLangFor(r)).toBe('fr');
  });
  it('profil enfant qui a coupé l’option : règles normales ; adulte qui l’a activée : doublé partout', () => {
    expect(resolveTitleLangPrefs(withRule('anime', 'vost', { dubOnly: false }), { kinds: ['anime'], kid: true }).origin).toBe('anime');
    expect(resolveTitleLangPrefs(prefs({ dubOnly: true }), { kinds: [], kid: false }).origin).toBe('dub-only');
  });
  it('la règle la plus précise l’emporte : anime avant série', () => {
    const lp = withRule('series', 'dub', { anime: genrePresetPrefs('vost', DEFAULT_LANG_PREFS.anime) });
    expect(resolveTitleLangPrefs(lp, { kinds: ['anime', 'series'] })).toMatchObject({ origin: 'anime', audio: 'vo' });
    expect(resolveTitleLangPrefs(lp, { kinds: ['series'] })).toMatchObject({ origin: 'series', audio: 'fr' });
    // Règle d'anime coupée : on passe à la suivante.
    expect(resolveTitleLangPrefs(withRule('series', 'vost'), { kinds: ['anime', 'series'] }).origin).toBe('series');
  });
  it('langue retenue pour la série : elle oriente la source (VO si c’est la langue d’origine)', () => {
    const r = resolveTitleLangPrefs(prefs(), { kinds: ['series'], rememberedAudio: 'en' });
    expect(r).toMatchObject({ origin: 'memory', sourceAudio: 'en', audio: 'fr' });
    expect(sourceLangFor(r, 'en')).toBe('original');
    expect(sourceLangFor(r, 'ko')).toBe('en');
    // Même langue que la règle : rien de plus.
    expect(resolveTitleLangPrefs(prefs(), { kinds: [], rememberedAudio: 'fr' }).origin).toBe('general');
  });
  it('VOSTFR sur les séries : la source VO est visée', () => {
    expect(sourceLangFor(resolveTitleLangPrefs(withRule('series', 'vost'), { kinds: ['series'] }), 'en')).toBe('original');
  });
});

describe('pistes choisies au lancement', () => {
  const audio = [a('en', 'eng'), a('fr', 'fre')];
  const subs = [s('sfr', 'fre'), s('sen', 'eng'), s('sforced', 'fre', { forced: true })];

  it('règle « doublé » : VF et seulement les sous-titres forcés', () => {
    const lp = resolveTitleLangPrefs(withRule('cartoon', 'dub'), { kinds: ['cartoon'] });
    expect(pickTracks(audio, subs, lp)).toMatchObject({ audioId: 'fr', subId: 'sforced' });
  });
  it('règle « doublé » sans VF dans le fichier : VO avec sous-titres dans ma langue', () => {
    const lp = resolveTitleLangPrefs(withRule('cartoon', 'dub'), { kinds: ['cartoon'] });
    expect(pickTracks([a('en', 'eng')], subs, lp)).toMatchObject({ audioId: 'en', subId: 'sfr' });
  });
  it('règle VOSTFR : audio d’origine et sous-titres français', () => {
    const lp = resolveTitleLangPrefs(withRule('series', 'vost'), { kinds: ['series'] });
    expect(pickTracks(audio, subs, lp, { originalLang: 'en' })).toMatchObject({ audioId: 'en', subId: 'sfr' });
  });
  it('règle VO sans sous-titres', () => {
    const lp = resolveTitleLangPrefs(withRule('docs', 'vo'), { kinds: ['docs'] });
    expect(pickTracks(audio, subs, lp, { originalLang: 'en' })).toMatchObject({ audioId: 'en', subId: null });
  });
  it('profil enfant : VF même si l’anime est réglé en VOSTFR', () => {
    const lp = resolveTitleLangPrefs(withRule('anime', 'vost'), { kinds: ['anime'], kid: true });
    expect(pickTracks([a('ja', 'jpn'), a('fr', 'fre')], subs, lp, { originalLang: 'ja' })).toMatchObject({ audioId: 'fr', subId: 'sforced' });
  });
});

describe('langues retenues par série', () => {
  beforeEach(() => {
    localStorage.clear();
    setSession('jeton', new Date(Date.now() + 3600_000).toISOString(), 'gregoire');
  });

  it('propres à chaque profil', () => {
    setActiveProfile('parent');
    remember('tv:1399', { audio: 'en', sub: 'fr' });
    setActiveProfile('enfant');
    expect(getMemory('tv:1399')).toEqual({});
    setActiveProfile('parent');
    expect(getMemory('tv:1399')).toEqual({ audio: 'en', sub: 'fr' });
    expect(rememberedCount()).toBe(1);
    forgetAllMemory();
    expect(rememberedCount()).toBe(0);
  });

  it('synchronisation : instantané compact sous 3,5 Ko, fusion sur un autre appareil', () => {
    setActiveProfile('parent');
    for (let i = 0; i < 150; i++) remember('tv:' + (100000 + i), { audio: 'en', sub: i % 2 ? 'off' : 'fr' });
    const snap = memorySnapshot();
    expect(JSON.stringify(snap).length).toBeLessThan(3500);
    // La copie envoyée au compte suit chaque choix.
    expect(snapshotPrefs().langMemory).toEqual(snap);
    expect(snap['tv:100149']).toEqual(['en', 'off']);
    expect(snap['tv:100000']).toBeUndefined();
    localStorage.clear();
    setSession('jeton', new Date(Date.now() + 3600_000).toISOString(), 'gregoire');
    setActiveProfile('parent');
    applyPrefs({ langMemory: { ...snap, 'tv:bad': ['<script>', 1] } });
    expect(getMemory('tv:100149')).toEqual({ audio: 'en', sub: 'off' });
    expect(getMemory('tv:bad')).toEqual({});
  });
});

describe('réglage « Toujours dans ma langue » enregistré', () => {
  beforeEach(() => localStorage.clear());
  it('absent par défaut, réglable, puis retiré pour un nouveau profil', () => {
    expect(getLangPrefs().dubOnly).toBeUndefined();
    setLangPrefs({ dubOnly: false });
    expect(getLangPrefs().dubOnly).toBe(false);
    clearDubOnly();
    expect(getLangPrefs().dubOnly).toBeUndefined();
    setGenrePreset('series', 'vost');
    expect(genrePresetOf(getLangPrefs().series, getLangPrefs())).toBe('vost');
  });
});

describe('synchronisation de « Toujours dans ma langue »', () => {
  beforeEach(() => localStorage.clear());
  it('clé à part dans les réglages du profil, défaut rétabli quand elle manque', async () => {
    expect('langDubOnly' in snapshotPrefs()).toBe(false);
    setLangPrefs({ dubOnly: false });
    const snap = snapshotPrefs();
    expect(snap.langDubOnly).toBe(false);
    expect((snap.langPrefs as LangPrefs).dubOnly).toBeUndefined();
    // Autre profil sans réglage : le choix du profil précédent ne reste pas sur l'appareil.
    applyPrefs({ langPrefs: snap.langPrefs });
    expect(getLangPrefs().dubOnly).toBeUndefined();
    applyPrefs({ langDubOnly: true });
    expect(getLangPrefs().dubOnly).toBe(true);
  });
});
