/*
 * Choix simples des règles de langue par genre (LAST-1681), pour l'écran des réglages : chargé avec lui, hors démarrage.
 * Le moteur des règles est dans data/langPrefs.ts (`resolveTitleLangPrefs`).
 */
import { getLangPrefs, LANG_MINE, LANG_VO, mineOf, setLangPrefs, type GenreKind, type GenrePrefs, type LangPrefs } from './langPrefs';
import { t as tr } from '../i18n';

/**
 * Choix simples proposés pour une règle (réglages lisibles par tout le monde) :
 * - `same` : comme les autres titres (règle coupée) ;
 * - `dub` : doublé dans ma langue (sous-titres forcés seulement ; dans ma langue si la version doublée manque) ;
 * - `vost` : version originale, sous-titres dans ma langue si l'audio n'est pas dans ma langue ;
 * - `vo` : version originale sans sous-titres.
 * `custom` : réglage détaillé hérité d'une ancienne version, gardé tel quel tant qu'on ne le change pas.
 */
export type GenrePreset = 'same' | 'dub' | 'vost' | 'vo' | 'custom';
export const GENRE_PRESETS: ReadonlyArray<readonly [Exclude<GenrePreset, 'custom'>, string]> = [
  ['same', tr('Comme les autres titres')], ['dub', tr('Doublé dans ma langue (VF)')], ['vost', tr('Version originale sous-titrée (VOSTFR)')], ['vo', tr('Version originale sans sous-titres')],
];

export function genrePresetPrefs(preset: GenrePreset, base: GenrePrefs): GenrePrefs {
  if (preset === 'dub') return { on: true, audio: LANG_MINE, subs: LANG_MINE, ifForeign: true };
  if (preset === 'vost') return { on: true, audio: LANG_VO, subs: LANG_MINE, ifForeign: true };
  if (preset === 'vo') return { on: true, audio: LANG_VO, subs: 'none', ifForeign: true };
  return { ...base, on: false };
}

/** Choix simple correspondant à une règle enregistrée ; `custom` si elle ne correspond à aucun (ancien réglage détaillé). */
export function genrePresetOf(g: GenrePrefs, lp: Pick<LangPrefs, 'audio'>): GenrePreset {
  if (!g.on) return 'same';
  const mine = mineOf(lp);
  const audioMine = g.audio === LANG_MINE || g.audio === mine;
  const subsMine = g.subs === LANG_MINE || g.subs === mine;
  // Animes : la VO est le japonais.
  const audioVo = g.audio === LANG_VO || (g.audio === 'ja' && mine !== 'ja');
  if (audioMine && (g.subs === 'forced' || g.subs === 'none' || (subsMine && g.ifForeign))) return 'dub';
  if (audioVo && subsMine && g.ifForeign) return 'vost';
  if (audioVo && g.subs === 'none') return 'vo';
  return 'custom';
}


/** Enregistre le choix simple d'un genre (voir `GENRE_PRESETS`) ; `custom` ne change rien. */
export function setGenrePreset(kind: GenreKind, preset: GenrePreset): LangPrefs {
  if (preset === 'custom') return getLangPrefs();
  return setLangPrefs({ [kind]: genrePresetPrefs(preset, getLangPrefs()[kind]) });
}
