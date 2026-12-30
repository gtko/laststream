import { normalizeLang } from '../player/tracks';
import { readSubStyle } from '../player/subs';
import { getVideoLang } from './prefs';
import { t as tr } from '../i18n';

export const LANG_PREFS_KEY = 'laststream.langprefs';

export const LANG_VO = 'vo';
export const LANG_NONE = 'none';
export const LANG_MAIN = 'main';

export interface GenrePrefs {
  on: boolean;
  audio: string;
  subs: string;
  ifForeign: boolean;
}
export type AnimePrefs = GenrePrefs;

export const GENRE_KINDS = ['anime', 'cartoon', 'docs', 'series'] as const;
export type GenreKind = (typeof GENRE_KINDS)[number];

export const LANG_MINE = 'main';
const GENRE_AUDIO = [LANG_MINE, 'fr', 'ja', 'en', LANG_VO];
const GENRE_SUBS = ['none', LANG_MINE, 'fr', 'en', 'forced'];
const DEFAULT_ANIME_PREFS: GenrePrefs = { on: false, audio: 'ja', subs: 'fr', ifForeign: true };
const DEFAULT_GENRE_PREFS: GenrePrefs = { on: false, audio: LANG_MINE, subs: LANG_MINE, ifForeign: true };

export const mineOf = (lp: Pick<LangPrefs, 'audio'>): string => (lp.audio === LANG_VO ? 'fr' : lp.audio);

export interface LangPrefs {
  audio: string;
  audio2: string;
  subsOn: boolean;
  subs: string;
  learn: boolean;
  learnLang: string;
  anime: GenrePrefs;
  cartoon: GenrePrefs;
  docs: GenrePrefs;
  series: GenrePrefs;
  dubOnly?: boolean;
}

export const DEFAULT_LANG_PREFS: LangPrefs = {
  audio: 'fr', audio2: LANG_VO, subsOn: true, subs: LANG_MAIN, learn: false, learnLang: 'en',
  anime: DEFAULT_ANIME_PREFS, cartoon: DEFAULT_GENRE_PREFS, docs: DEFAULT_GENRE_PREFS, series: DEFAULT_GENRE_PREFS,
};

export const dubOnlyOf = (lp: LangPrefs, kid: boolean): boolean => (lp.dubOnly === undefined ? kid : lp.dubOnly);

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

export function normalizeLangPrefs(x: unknown, base: LangPrefs = DEFAULT_LANG_PREFS): LangPrefs {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  return {
    audio: code(o.audio, base.audio, [LANG_VO]),
    audio2: code(o.audio2, base.audio2, [LANG_VO, LANG_NONE]),
    subsOn: typeof o.subsOn === 'boolean' ? o.subsOn : base.subsOn,
    subs: code(o.subs, base.subs, [LANG_MAIN]),
    learn: typeof o.learn === 'boolean' ? o.learn : base.learn,
    learnLang: code(o.learnLang, base.learnLang),
    ...(Object.fromEntries(GENRE_KINDS.map((k) => [k, normalizeGenre(o[k], base[k])])) as Record<GenreKind, GenrePrefs>),
    ...(typeof o.dubOnly === 'boolean' ? { dubOnly: o.dubOnly } : {}),
  };
}

export function legacyLangPrefs(): LangPrefs {
  let audio = 'fr';
  try { audio = getVideoLang().lang; } catch {}
  let subsOn = true;
  try { subsOn = readSubStyle().mode !== 'off'; } catch {}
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

export function setLangPrefs(patch: Partial<LangPrefs>): LangPrefs {
  const next = normalizeLangPrefs({ ...getLangPrefs(), ...patch });
  try { globalThis.localStorage?.setItem(LANG_PREFS_KEY, JSON.stringify(next)); } catch {}
  return next;
}


export function wantedSubLang(lp: LangPrefs): string {
  if (lp.learn && lp.learnLang !== lp.audio) return lp.learnLang;
  return lp.subs === LANG_MAIN ? lp.audio : lp.subs;
}

export function setAnimePrefs(patch: Partial<AnimePrefs>): LangPrefs {
  return setLangPrefs({ anime: { ...getLangPrefs().anime, ...patch } });
}

export function clearDubOnly(): void {
  const { dubOnly: _gone, ...rest } = getLangPrefs();
  try { globalThis.localStorage?.setItem(LANG_PREFS_KEY, JSON.stringify(rest)); } catch {}
}

export interface EffectiveLangPrefs extends LangPrefs {
  native?: string;
  subsAlways?: boolean;
  forcedOnly?: boolean;
  noSubs?: boolean;
  sourceAudio?: string;
  useMemory?: boolean;
  origin?: 'general' | 'dub-only' | GenreKind | 'memory';
}
