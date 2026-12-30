import { t } from '../i18n';
const BASE_ALL = 18;
const BASE_ONE = 36;
const PEOPLE_ALL = 12;
const PEOPLE_ONE = 24;
export const MAX_PAGES_PER_CLICK = 3;

export function batchSize(kind: string, filter: string) {
  const single = filter !== 'all';
  return kind === 'people' ? (single ? PEOPLE_ONE : PEOPLE_ALL) : (single ? BASE_ONE : BASE_ALL);
}

export function sectionLimit(kind: string, filter: string, lots: unknown) {
  return batchSize(kind, filter) * (1 + Math.max(0, Number(lots) || 0));
}

export function needsMore(loaded: number, limit: number, done: boolean) {
  return !done && loaded < limit;
}

export function hiddenCount(loaded: number, limit: number) {
  return Math.max(0, loaded - limit);
}

export function moreLabel(loaded: number, limit: number, done: boolean) {
  const rest = hiddenCount(loaded, limit);
  if (!rest && done) return '';
  return rest ? t('Charger plus ({rest}{v} restant{v2})', { rest, v: (done ? '' : '+'), v2: (rest > 1 ? 's' : '') }) : t('Charger plus');
}

export const hasMore = (loaded: number, limit: number, done: boolean) => hiddenCount(loaded, limit) > 0 || !done;
