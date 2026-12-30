import type { DownloadManager } from './manager';

export function moveInQueue(m: Pick<DownloadManager, 'list' | 'reorder'>, id: string, to: -1 | 1 | 'top'): boolean {
  const ids = m.list().filter((it) => it.state !== 'done').map((it) => it.id);
  const from = ids.indexOf(id);
  if (from < 0) return false;
  const target = to === 'top' ? 0 : from + to;
  if (target < 0 || target >= ids.length || target === from) return false;
  ids.splice(from, 1);
  ids.splice(target, 0, id);
  m.reorder(ids);
  return true;
}
