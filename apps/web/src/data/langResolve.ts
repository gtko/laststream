import { normalizeLang } from '../player/tracks';
import { isAnime, type AnimeFacts } from './anime';
import { dubOnlyOf, LANG_MINE, LANG_NONE, mineOf, type EffectiveLangPrefs, type GenreKind, type GenrePrefs, type LangPrefs } from './langPrefs';

const DUB_RULE: GenrePrefs = { on: true, audio: LANG_MINE, subs: LANG_MINE, ifForeign: true };

const ANIMATION = 16;
const DOCUMENTARY = 99;
const KIDS_TV = 10762;

export function langKindsOf(it: (AnimeFacts & { type?: string }) | null | undefined): GenreKind[] {
  if (!it) return [];
  const g = it.genreIds ?? [];
  const out: GenreKind[] = [];
  if (isAnime(it)) out.push('anime');
  else if (g.includes(ANIMATION) || g.includes(KIDS_TV)) out.push('cartoon');
  if (g.includes(DOCUMENTARY)) out.push('docs');
  if (it.type === 'tv' || it.type === 'series') out.push('series');
  return out;
}

function applyGenre(lp: LangPrefs, g: GenrePrefs): EffectiveLangPrefs {
  const native = mineOf(lp);
  const audio = g.audio === LANG_MINE ? native : g.audio;
  const subs = g.subs === LANG_MINE ? native : g.subs === 'fr' || g.subs === 'en' ? g.subs : native;
  return {
    ...lp,
    audio,
    audio2: audio === lp.audio ? lp.audio2 : lp.audio,
    subsOn: g.subs !== 'none',
    subs,
    learn: false,
    native,
    subsAlways: !g.ifForeign,
    forcedOnly: g.subs === 'forced',
    noSubs: g.subs === 'none',
  };
}

export function resolveLangPrefs(lp: LangPrefs, anime: boolean): EffectiveLangPrefs {
  return resolveTitleLangPrefs(lp, { kinds: anime ? ['anime'] : [] });
}

export interface TitleLangFacts {
  kinds: readonly GenreKind[];
  kid?: boolean;
  rememberedAudio?: string;
}

export function resolveTitleLangPrefs(lp: LangPrefs, facts: TitleLangFacts): EffectiveLangPrefs {
  if (dubOnlyOf(lp, !!facts.kid)) {
    const native = mineOf(lp);
    return { ...applyGenre(lp, DUB_RULE), audio2: LANG_NONE, native, useMemory: false, origin: 'dub-only' };
  }
  const kind = facts.kinds.find((k) => lp[k].on);
  const base: EffectiveLangPrefs = kind ? { ...applyGenre(lp, lp[kind]), origin: kind } : { ...lp, origin: 'general' };
  base.useMemory = true;
  const remembered = normalizeLang(facts.rememberedAudio);
  if (remembered && remembered !== normalizeLang(base.audio)) return { ...base, sourceAudio: remembered, origin: 'memory' };
  return base;
}
