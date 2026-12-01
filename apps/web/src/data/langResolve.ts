/*
 * Moteur des règles de langue (LAST-1681) : réglages effectifs d'un titre selon le profil, la langue retenue pour la série
 * et le genre. Chargé avec le lecteur, hors démarrage ; lu par `langPrefsOf` (player/sessionState.js).
 */
import { normalizeLang } from '../player/tracks';
import { isAnime, type AnimeFacts } from './anime';
import { dubOnlyOf, LANG_MINE, LANG_NONE, mineOf, type EffectiveLangPrefs, type GenreKind, type GenrePrefs, type LangPrefs } from './langPrefs';

/** Règle « doublé dans ma langue » (sous-titres forcés seulement ; dans ma langue si la version doublée manque). */
const DUB_RULE: GenrePrefs = { on: true, audio: LANG_MINE, subs: LANG_MINE, ifForeign: true };

/** Genres TMDB : Animation, Documentaire, Jeunesse (séries « Kids »). */
const ANIMATION = 16;
const DOCUMENTARY = 99;
const KIDS_TV = 10762;

/**
 * Genres d'un titre pour les règles de langue (voir `resolveTitleLangPrefs`), du plus précis au plus large :
 * anime, dessin animé (Animation ou Jeunesse, hors anime), documentaire, série.
 */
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

/** Applique une règle de genre aux réglages généraux. */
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

/** Compatibilité : réglages d'un titre selon qu'il est un anime ou non. */
export function resolveLangPrefs(lp: LangPrefs, anime: boolean): EffectiveLangPrefs {
  return resolveTitleLangPrefs(lp, { kinds: anime ? ['anime'] : [] });
}

export interface TitleLangFacts {
  /** Genres du titre, dans l'ordre de priorité (voir `langKindsOf`). */
  kinds: readonly GenreKind[];
  /** Profil enfant : « Toujours dans ma langue » activé d'office tant que le profil ne l'a pas réglé. */
  kid?: boolean;
  /** Langue audio retenue pour ce titre (choix manuel sur un épisode précédent), code de langue. */
  rememberedAudio?: string;
}

/**
 * Réglages effectifs d'un titre. Ordre : « Toujours dans ma langue » (profil), puis langue retenue pour la série (elle
 * oriente aussi le choix de la source), puis règle du genre, puis réglages généraux.
 */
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
