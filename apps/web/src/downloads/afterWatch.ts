import { isKidProfile } from '../data/auth';
import { getDownloads } from './service';
import { getDeleteAfterWatch } from './settings';
import { downloadId } from './types';

export async function onWatched(key: string, season?: number, episode?: number): Promise<void> {
  try {
    if (!getDeleteAfterWatch() || isKidProfile()) return;
    const m = await getDownloads();
    const id = downloadId(key, season, episode);
    if (!m || m.get(id)?.state !== 'done') return;
    await m.remove(id);
  } catch {
  }
}

export function watchedPlan(offline: boolean, key: string, season?: number, episode?: number): { later: { key: string; season?: number; episode?: number } | null } {
  return { later: offline ? { key, season, episode } : null };
}
