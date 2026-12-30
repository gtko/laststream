import { isKidProfile, isServerMode } from '../data/auth';
import { getLangPrefs, GENRE_KINDS } from '../data/langPrefs';
import { langKindsOf, resolveTitleLangPrefs } from '../data/langResolve';
import { addonNextEpisode } from './addonRequest';
import { audioLangsFor } from '../sources/load';
import { state as appState } from '../ui/state';
import { originSummary } from '../sources/info';
import { browserCaps } from './caps';
import { partLabel } from '../data/episodeParts';
import { MiniState } from './mini';
import { getMemory } from './memory';
import { nextEpisode } from './progress';
import { langFromTitle, normalizeLang } from './tracks';
import { t } from '../i18n';
import type { EffectiveLangPrefs, GenreKind } from '../data/langPrefs';
import type { SourceView } from '../sources/info';
import type { EpisodeRef, PlayerSession, PlayerState } from './sessionTypes';
export const S: PlayerState = {
  ui: null,
  who: null,
  whoUsed: false,
  bubble: null,
  thumbs: null,
  feed: null,
  rangeFeed: null,
  html: null,
  mpv: null,
  av: null,
  nativeEng: null,
  P: null,
  shell: null,
  shellFullscreen: false,
  shellPip: false,
  nativeMini: false,
  lastMiniRect: null,
};


export const AUTOPIP_KEY = 'laststream.player.autopip';
export const THUMBS_KEY = 'laststream.player.thumbs';
export const MAX_ATTEMPTS = 6;
export const AUTOSYNC_TARGET = 90;
export const AUTOSYNC_MIN = 25;

export const storeGet = (k: string): string | null => { try { return globalThis.localStorage.getItem(k); } catch (_) { return null; } };
export const storeSet = (k: string, v: string): void => { try { globalThis.localStorage.setItem(k, v); } catch (_) {} };
export const getCaps = browserCaps;
export const miniState = new MiniState({
  getItem: (k) => storeGet(k),
  setItem: (k, v) => storeSet(k, v),
});

export type TitleLike = Pick<PlayerSession, 'req' | 'model'>;

function titleKinds(p: TitleLike): GenreKind[] {
  const m = p.model;
  const it = appState.byKey.get(p.req.key);
  const type = p.req.type;
  const found = new Set([
    ...langKindsOf(m && { genreIds: m.genreIds, originalLanguage: m.origLangCode, originCountry: m.originCountry, type }),
    ...langKindsOf(it && { ...it, type }),
  ]);
  return GENRE_KINDS.filter((k) => found.has(k));
}

export const langPrefsOf = (p: TitleLike | null): EffectiveLangPrefs => resolveTitleLangPrefs(getLangPrefs(), p
  ? { kinds: titleKinds(p), kid: isKidProfile(), rememberedAudio: getMemory(p.req.key).audio }
  : { kinds: [], kid: isKidProfile() });
export const activeLangPrefs = () => langPrefsOf(S.P);

export function audioPreference() {
  const lp = activeLangPrefs();
  const mem = S.P && lp.useMemory !== false ? getMemory(S.P.req.key) : {};
  return audioLangsFor(lp, mem.audio, S.P ? originalLangOf(S.P) : '');
}

export function originalLangOf(p: TitleLike): string {
  const origName = p.model && p.model.origLang ? String(p.model.origLang) : '';
  return origName ? langFromTitle(origName) || normalizeLang(origName) : '';
}

const seLabel = (r: EpisodeRef): string => (r.season != null ? 'S' + r.season + ':É' + r.episode : '');

export function headingFor(p: PlayerSession): [string, string] {
  if (p.req.season == null) return [p.meta.title || p.req.name || '', ''];
  const eps = p.episodes.get(p.cur.season ?? -1);
  const ep = eps && eps.find((e) => e.episode === p.cur.episode);
  const name = ep && ep.part ? ep.part.title : ep && ep.name;
  return [p.meta.title || p.req.name || '', seLabel(p.cur) + (name ? ' « ' + name + ' »' : '') + (ep && ep.part ? ' · ' + partLabel(ep.part) : '')];
}

export const sourceLine = (v: SourceView): string => [v.quality, v.langs.map((l) => l.label).join('/'), v.provider, originSummary(v.origins, 1)].filter(Boolean).join(' · ');

export const nextRef = () => (S.P && S.P.addon ? addonNextEpisode(S.P.addon.videos, S.P.cur) : S.P && S.P.req.type === 'tv' && S.P.cur.season != null ? nextEpisode(S.P.seasons, { season: S.P.cur.season, episode: S.P.cur.episode as number }) : null);

export const hasEpisodesPanel = (p: PlayerSession): boolean => p.req.type === 'tv' && !p.addon;

export const abortError = () => new Error(t('annulé'));

export const badKey = (p: PlayerSession): string => p.req.key + ':' + (p.cur.season ?? '') + ':' + (p.cur.episode ?? '');
export const describeView = (v: SourceView): string => [v.quality, v.sourceType, v.langs.map((l) => l.label).join('/'), v.provider].filter(Boolean).join(' · ') || t('Source');

export const notesAllowed = () => isServerMode() && !isKidProfile();
