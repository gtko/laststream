import { getLangPrefs, LANG_MINE, LANG_VO, mineOf, setLangPrefs, type GenreKind, type GenrePrefs, type LangPrefs } from './langPrefs';
import { t as tr } from '../i18n';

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

export function genrePresetOf(g: GenrePrefs, lp: Pick<LangPrefs, 'audio'>): GenrePreset {
  if (!g.on) return 'same';
  const mine = mineOf(lp);
  const audioMine = g.audio === LANG_MINE || g.audio === mine;
  const subsMine = g.subs === LANG_MINE || g.subs === mine;
  const audioVo = g.audio === LANG_VO || (g.audio === 'ja' && mine !== 'ja');
  if (audioMine && (g.subs === 'forced' || g.subs === 'none' || (subsMine && g.ifForeign))) return 'dub';
  if (audioVo && subsMine && g.ifForeign) return 'vost';
  if (audioVo && g.subs === 'none') return 'vo';
  return 'custom';
}


export function setGenrePreset(kind: GenreKind, preset: GenrePreset): LangPrefs {
  if (preset === 'custom') return getLangPrefs();
  return setLangPrefs({ [kind]: genrePresetPrefs(preset, getLangPrefs()[kind]) });
}
