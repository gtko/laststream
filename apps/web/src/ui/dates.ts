/* Port du prototype (voir tools/port-prototype.mjs). */
import { DAY_MS } from './constants.js';
import { t, intlLocale } from '../i18n';

export const todayStr = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
export const addDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * DAY_MS).toISOString().slice(0, 10);
export const dayDiff = (iso: unknown) => Math.round((Date.parse(String(iso).slice(0, 10)) - Date.parse(todayStr())) / DAY_MS);
export const isFuture = (iso: unknown) => !!iso && dayDiff(iso) > 0;
export const fmtShort = (iso: unknown) => {
  const d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString(intlLocale(), { day: 'numeric', month: 'short' });
};
export function countdown(iso: unknown) {
  const n = dayDiff(iso);
  if (n < 0) return '';
  if (n === 0) return t('aujourd’hui');
  if (n === 1) return 'demain';
  if (n < 61) return t('dans {n} jours', { n });
  return t('dans {v} mois', { v: Math.round(n / 30) });
}

/** Titre déjà sorti d'après sa date (film : sortie, série : première diffusion). Sans date : non sorti. */
export const isReleasedItem = (it: { date?: unknown } | null | undefined) => !!it && !!it.date && String(it.date).slice(0, 10) <= todayStr();

/** Filtre de requête « déjà sorti » pour discover. */
export const releasedParams = (type: string) => (type === 'tv' ? { 'first_air_date.lte': todayStr() } : { 'primary_release_date.lte': todayStr() });
