/*
 * Préférences de langue audio / sous-titres du profil, appliquées au démarrage de chaque lecture.
 * Stockées dans le navigateur (une clé JSON de moins de 500 octets) et synchronisées avec le compte comme les autres
 * réglages du profil : `snapshotPrefs` les place sous la clé `langPrefs`, `applyPrefs` les relit.
 * La source de vérité du mode des sous-titres (Auto / Toujours / Jamais du panneau du lecteur) est `subsOn` ici.
 */
import { normalizeLang } from '../player/tracks';
import { readSubStyle } from '../player/subs';
import { getVideoLang } from './prefs';
import { t as tr } from '../i18n';

export const LANG_PREFS_KEY = 'laststream.langprefs';

/** Langue audio « version originale » (langue d'origine du titre) et « aucune ». */
export const LANG_VO = 'vo';
export const LANG_NONE = 'none';
/** Sous-titres dans la langue audio principale. */
export const LANG_MAIN = 'main';

/**
 * Règle de langue d'un genre (animes, dessins animés, documentaires, séries) : remplace les réglages généraux pour ces
 * titres seulement. Même forme pour tous les genres ; les animes l'ont eue en premier (d'où le nom historique).
 */
export interface GenrePrefs {
  /** Interrupteur : désactivé, ces titres suivent les réglages généraux. */
  on: boolean;
  /** Audio visé : `main` (ma langue), `fr`, `ja`, `en`, ou `vo` (langue d'origine du titre). */
  audio: string;
  /** Sous-titres : `none`, `main` (ma langue), `fr`, `en` ou `forced` (forcés de ma langue seulement). */
  subs: string;
  /** Sous-titres seulement si l'audio n'est pas dans ma langue (langue audio principale générale). */
  ifForeign: boolean;
}
export type AnimePrefs = GenrePrefs;

/** Genres qui peuvent avoir leur règle, dans l'ordre de priorité (un anime est aussi un dessin animé et souvent une série). */
export const GENRE_KINDS = ['anime', 'cartoon', 'docs', 'series'] as const;
export type GenreKind = (typeof GENRE_KINDS)[number];

/** Ma langue (langue audio principale générale) dans une règle. */
export const LANG_MINE = 'main';
const GENRE_AUDIO = [LANG_MINE, 'fr', 'ja', 'en', LANG_VO];
const GENRE_SUBS = ['none', LANG_MINE, 'fr', 'en', 'forced'];
const DEFAULT_ANIME_PREFS: GenrePrefs = { on: false, audio: 'ja', subs: 'fr', ifForeign: true };
const DEFAULT_GENRE_PREFS: GenrePrefs = { on: false, audio: LANG_MINE, subs: LANG_MINE, ifForeign: true };

/** Ma langue : la langue audio principale (`fr` quand elle est réglée sur « version originale »). */
export const mineOf = (lp: Pick<LangPrefs, 'audio'>): string => (lp.audio === LANG_VO ? 'fr' : lp.audio);

/** Anciennes listes détaillées de la section Anime (normalisation des réglages enregistrés). */

export interface LangPrefs {
  /** Langue audio principale (code à deux lettres). */
  audio: string;
  /** Langue audio secondaire : code, `vo` (version originale) ou `none`. */
  audio2: string;
  /** Sous-titres quand l'audio n'est pas dans la langue principale. */
  subsOn: boolean;
  /** Langue des sous-titres : `main` (= langue principale) ou un code. */
  subs: string;
  /** Mode apprentissage : audio et sous-titres dans la langue apprise, doublés de la langue principale. */
  learn: boolean;
  learnLang: string;
  /** Règles par genre. */
  anime: GenrePrefs;
  cartoon: GenrePrefs;
  docs: GenrePrefs;
  series: GenrePrefs;
  /**
   * « Toujours dans ma langue » : version doublée pour tout, règles de genre et langues retenues par série ignorées.
   * Absent tant que le profil ne l'a pas réglé : activé alors sur un profil enfant, coupé sinon (voir `dubOnlyOf`).
   */
  dubOnly?: boolean;
}

export const DEFAULT_LANG_PREFS: LangPrefs = {
  audio: 'fr', audio2: LANG_VO, subsOn: true, subs: LANG_MAIN, learn: false, learnLang: 'en',
  anime: DEFAULT_ANIME_PREFS, cartoon: DEFAULT_GENRE_PREFS, docs: DEFAULT_GENRE_PREFS, series: DEFAULT_GENRE_PREFS,
};

/** « Toujours dans ma langue » en vigueur : réglage du profil, sinon activé d'office sur un profil enfant. */
export const dubOnlyOf = (lp: LangPrefs, kid: boolean): boolean => (lp.dubOnly === undefined ? kid : lp.dubOnly);

/** Langues proposées (code, libellé), dans l'ordre d'affichage. */
export const LANG_CHOICES: ReadonlyArray<readonly [string, string]> = [
  ['fr', tr('Français')], ['en', tr('Anglais')], ['ja', tr('Japonais')], ['es', tr('Espagnol')], ['de', tr('Allemand')], ['it', tr('Italien')],
  ['ko', tr('Coréen')], ['pt', tr('Portugais')], ['zh', tr('Chinois')], ['ru', tr('Russe')], ['ar', tr('Arabe')], ['nl', tr('Néerlandais')], ['pl', tr('Polonais')], ['tr', tr('Turc')], ['sv', tr('Suédois')],
];
const KNOWN = new Set(LANG_CHOICES.map(([c]) => c));

const code = (raw: unknown, fallback: string, extra: readonly string[] = []): string => {
  if (typeof raw !== 'string') return fallback;
  const t = raw.trim().toLowerCase();
  if (extra.includes(t)) return t;
  const c = normalizeLang(t);
  return KNOWN.has(c) ? c : fallback;
};

const oneOf = (raw: unknown, choices: readonly string[], fallback: string): string => {
  const t = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return choices.includes(t) ? t : fallback;
};

function normalizeGenre(x: unknown, base: GenrePrefs): GenrePrefs {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  return {
    on: typeof o.on === 'boolean' ? o.on : base.on,
    audio: oneOf(o.audio, GENRE_AUDIO, base.audio),
    subs: oneOf(o.subs, GENRE_SUBS, base.subs),
    ifForeign: typeof o.ifForeign === 'boolean' ? o.ifForeign : base.ifForeign,
  };
}

/** Réglages valides à partir de n'importe quelle valeur (champs inconnus ignorés, défauts pour le reste). */
export function normalizeLangPrefs(x: unknown, base: LangPrefs = DEFAULT_LANG_PREFS): LangPrefs {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  return {
    audio: code(o.audio, base.audio, [LANG_VO]),
    audio2: code(o.audio2, base.audio2, [LANG_VO, LANG_NONE]),
    subsOn: typeof o.subsOn === 'boolean' ? o.subsOn : base.subsOn,
    subs: code(o.subs, base.subs, [LANG_MAIN]),
    // Mode apprentissage retiré de l'interface (LAST-184) : toujours coupé à la lecture, quelle que soit la valeur stockée.
    // Le moteur (player/langPolicy.ts) le lit encore pour les réglages qu'on lui passe explicitement.
    learn: false,
    learnLang: code(o.learnLang, base.learnLang),
    ...(Object.fromEntries(GENRE_KINDS.map((k) => [k, normalizeGenre(o[k], base[k])])) as Record<GenreKind, GenrePrefs>),
    ...(typeof o.dubOnly === 'boolean' ? { dubOnly: o.dubOnly } : {}),
  };
}

/** Valeurs de départ pour qui n'a encore rien enregistré : l'ancien réglage de langue et le mode des sous-titres du lecteur. */
export function legacyLangPrefs(): LangPrefs {
  let audio = 'fr';
  try { audio = getVideoLang().lang; } catch { /* langue par défaut */ }
  let subsOn = true;
  try { subsOn = readSubStyle().mode !== 'off'; } catch { /* activés */ }
  return normalizeLangPrefs({ audio, subsOn });
}

function readRaw(): unknown {
  try {
    const raw = globalThis.localStorage?.getItem(LANG_PREFS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function hasStoredLangPrefs(): boolean {
  return readRaw() !== null;
}

export function getLangPrefs(): LangPrefs {
  const stored = readRaw();
  return stored ? normalizeLangPrefs(stored, legacyLangPrefs()) : legacyLangPrefs();
}

/** Enregistre (fusionne) des réglages et renvoie l'état résultant. */
export function setLangPrefs(patch: Partial<LangPrefs>): LangPrefs {
  const next = normalizeLangPrefs({ ...getLangPrefs(), ...patch });
  try { globalThis.localStorage?.setItem(LANG_PREFS_KEY, JSON.stringify(next)); } catch { /* valable pour la session seulement */ }
  return next;
}


/** Langue des sous-titres que ces réglages cherchent en premier (sert au classement des sous-titres externes). */
export function wantedSubLang(lp: LangPrefs): string {
  if (lp.learn && lp.learnLang !== lp.audio) return lp.learnLang;
  return lp.subs === LANG_MAIN ? lp.audio : lp.subs;
}

/** Enregistre (fusionne) les réglages des animes seulement. */
export function setAnimePrefs(patch: Partial<AnimePrefs>): LangPrefs {
  return setLangPrefs({ anime: { ...getLangPrefs().anime, ...patch } });
}

/** Retire le réglage « Toujours dans ma langue » : le défaut du profil (activé pour un enfant) s'applique de nouveau. */
export function clearDubOnly(): void {
  const { dubOnly: _gone, ...rest } = getLangPrefs();
  try { globalThis.localStorage?.setItem(LANG_PREFS_KEY, JSON.stringify(rest)); } catch { /* valable pour la session seulement */ }
}

/**
 * Réglages effectifs pour un titre : pour un titre couvert par une règle de genre activée, l'audio, les sous-titres et la
 * langue de l'utilisateur viennent de cette règle (mode apprentissage ignoré) ; sinon les réglages généraux, tels quels.
 * Les champs ajoutés sont lus par `pickTracks` ; le reste (classement des sources, sous-titres externes) lit les champs de base.
 */
export interface EffectiveLangPrefs extends LangPrefs {
  /** Règle : ma langue (audio principal général), distincte de l'audio visé. */
  native?: string;
  /** Règle : sous-titres même quand l'audio est dans ma langue. */
  subsAlways?: boolean;
  /** Règle : sous-titres forcés de ma langue seulement. */
  forcedOnly?: boolean;
  /** Règle : aucun sous-titre. */
  noSubs?: boolean;
  /** Langue audio visée par le classement des sources quand elle diffère de `audio` (langue retenue pour la série). */
  sourceAudio?: string;
  /** Les langues retenues pour ce titre (choix manuel pendant la lecture) s'appliquent-elles ? Faux en « Toujours dans ma langue ». */
  useMemory?: boolean;
  /** D'où viennent ces réglages : réglages généraux, « Toujours dans ma langue », règle d'un genre, langue retenue pour le titre. */
  origin?: 'general' | 'dub-only' | GenreKind | 'memory';
}
