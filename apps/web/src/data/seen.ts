export const SEEN_PROGRESS_RATIO = 0.9;

export interface SeenStore {
  isWatched(key: string, season?: number, episode?: number): boolean;
  getProgress(key: string, season?: number, episode?: number): { position: number; duration: number } | null;
}

export interface SeenItem {
  type: 'movie' | 'tv';
  id: number;
  key?: string;
}

export function isFullyWatched(item: SeenItem, store: SeenStore, completed: ReadonlySet<string> = new Set()): boolean {
  const key = item.key ?? `${item.type}:${item.id}`;
  if (item.type === 'tv') return completed.has(key);
  if (store.isWatched(key)) return true;
  const p = store.getProgress(key);
  return !!p && p.duration > 0 && p.position / p.duration >= SEEN_PROGRESS_RATIO;
}
