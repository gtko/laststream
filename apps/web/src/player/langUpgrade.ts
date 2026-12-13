/*
 * Repli de langue au lancement : aucune source dans la langue du profil n'était là à temps, la lecture est partie dans une autre
 * langue. Cette source n'est pas mémorisée pour la relance (voir launchCache.ts), et dès qu'une source dans la langue du profil
 * arrive d'un addon plus lent, le lecteur propose d'y passer, à la même position. Fonctions pures, testées.
 */
import type { Lang } from '../data/stream';
import type { Recommendation } from '../sources/rank';
import type { SourceView } from '../sources/info';
import { langName } from './tracks';

type KeyOf = (v: SourceView) => string;

/** Clé à retenir pour une recommandation lancée d'office : la source si c'est un repli de langue, '' sinon. */
export function fallbackKeyOf(rec: Pick<Recommendation, 'view' | 'languageFallback'> | null | undefined, keyOf: KeyOf): string {
  return rec && rec.languageFallback ? keyOf(rec.view) : '';
}

/** La source en cours est-elle le repli de langue lancé d'office (et non une source choisie ensuite) ? */
export function isFallbackLaunch(fallbackKey: string | undefined, current: SourceView | null | undefined, keyOf: KeyOf): boolean {
  return !!fallbackKey && !!current && keyOf(current) === fallbackKey;
}

/**
 * Source dans la langue du profil à proposer à la place du repli en cours : la recommandation sur la liste à jour, si elle n'est
 * plus un repli de langue et désigne une autre source. Null sinon (déjà proposé, plus en repli, rien de mieux).
 */
export function langUpgradeOf(
  state: { fallbackKey?: string; offered?: boolean; current: SourceView | null | undefined },
  rec: Recommendation | null,
  keyOf: KeyOf,
): SourceView | null {
  if (state.offered || !isFallbackLaunch(state.fallbackKey, state.current, keyOf)) return null;
  if (!rec || rec.languageFallback || keyOf(rec.view) === state.fallbackKey) return null;
  return rec.view;
}

/** Nom court de la langue visée : « VF », « VO », « multi-audio », sinon le nom de la langue (« Anglais »…). */
export function langLabel(lang: Lang | string): string {
  if (lang === 'fr') return 'VF';
  if (lang === 'original') return 'VO';
  if (lang === 'multi') return 'multi-audio';
  return langName(lang);
}
