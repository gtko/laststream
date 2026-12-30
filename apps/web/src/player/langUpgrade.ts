import type { Lang } from '../data/stream';
import type { Recommendation } from '../sources/rank';
import type { SourceView } from '../sources/info';
import { langName } from './tracks';

type KeyOf = (v: SourceView) => string;

export function fallbackKeyOf(rec: Pick<Recommendation, 'view' | 'languageFallback'> | null | undefined, keyOf: KeyOf): string {
  return rec && rec.languageFallback ? keyOf(rec.view) : '';
}

export function isFallbackLaunch(fallbackKey: string | undefined, current: SourceView | null | undefined, keyOf: KeyOf): boolean {
  return !!fallbackKey && !!current && keyOf(current) === fallbackKey;
}

export function langUpgradeOf(
  state: { fallbackKey?: string; offered?: boolean; current: SourceView | null | undefined },
  rec: Recommendation | null,
  keyOf: KeyOf,
): SourceView | null {
  if (state.offered || !isFallbackLaunch(state.fallbackKey, state.current, keyOf)) return null;
  if (!rec || rec.languageFallback || keyOf(rec.view) === state.fallbackKey) return null;
  return rec.view;
}

export function langLabel(lang: Lang | string): string {
  if (lang === 'fr') return 'VF';
  if (lang === 'original') return 'VO';
  if (lang === 'multi') return 'multi-audio';
  return langName(lang);
}
