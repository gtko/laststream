import type { HistoryItem } from './socialV2Api';
import { t } from '../i18n';

type HistoryMeta = { title: string; poster: string };
export type MetaFetcher = (kind: 'movie' | 'tv', id: number) => Promise<{ title?: string; name?: string; poster_path?: string | null }>;

const kindOf = (x: Pick<HistoryItem, 'type'>): 'movie' | 'tv' => (x.type === 'series' ? 'tv' : 'movie');

export const fallbackTitle = (x: Pick<HistoryItem, 'type'>): string => (x.type === 'series' ? t('Série') : t('Film'));

const needsMeta = (x: HistoryItem): boolean => !x.title || !x.poster;

export const usableHistory = (items: readonly HistoryItem[]): HistoryItem[] => items.filter((x) => Number.isFinite(x.tmdbId) && x.tmdbId > 0);

export async function enrichHistory(items: readonly HistoryItem[], fetchMeta: MetaFetcher, concurrency = 4): Promise<HistoryItem[]> {
  const list = usableHistory(items);
  const todo = new Map<string, { kind: 'movie' | 'tv'; id: number }>();
  for (const x of list) if (needsMeta(x)) todo.set(kindOf(x) + ':' + x.tmdbId, { kind: kindOf(x), id: x.tmdbId });
  const found = new Map<string, HistoryMeta | 'error' | 'missing'>();
  const jobs = [...todo.entries()];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < jobs.length) {
      const job = jobs[next++];
      if (!job) break;
      const [key, { kind, id }] = job;
      try {
        const raw = await fetchMeta(kind, id);
        const title = (raw && (raw.title || raw.name)) || '';
        found.set(key, title ? { title, poster: (raw && raw.poster_path) || '' } : 'missing');
      } catch {
        found.set(key, 'error');
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));
  const out: HistoryItem[] = [];
  for (const x of list) {
    if (!needsMeta(x)) { out.push(x); continue; }
    const meta = found.get(kindOf(x) + ':' + x.tmdbId);
    if (meta === 'missing') {
      if (!x.title) continue;
      out.push(x);
      continue;
    }
    const resolved = meta && meta !== 'error' ? meta : null;
    out.push({ ...x, title: x.title || (resolved ? resolved.title : fallbackTitle(x)), poster: x.poster || (resolved ? resolved.poster : '') || undefined });
  }
  return out;
}
