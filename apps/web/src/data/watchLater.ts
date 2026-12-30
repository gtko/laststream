import './auth';
import { tmdb } from './lt';
import { userStore } from './userStore';
import { isWatchedComplete } from './watchedHistory';

const PREF_KEY = 'laststream.watchlater.autoremove';

export function autoRemoveOn(): boolean {
  try {
    return localStorage.getItem(PREF_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setAutoRemove(on: boolean): void {
  try {
    localStorage.setItem(PREF_KEY, on ? '1' : '0');
  } catch {
  }
}

async function episodeCount(id: string): Promise<number> {
  try {
    const raw = await tmdb<{ number_of_episodes?: number }>('tv/' + id);
    return Number(raw.number_of_episodes) || 0;
  } catch {
    return 0;
  }
}

export async function leaveIfWatched(key: string, total?: number): Promise<boolean> {
  if (!autoRemoveOn() || !userStore.inLater(key)) return false;
  const [type, id = ''] = key.split(':');
  let done: boolean;
  if (type === 'movie') done = userStore.isWatched(key);
  else {
    const t = userStore.watchedTitle(key);
    if (!t) return false;
    const n = total ?? (await episodeCount(id));
    done = isWatchedComplete(t, n);
  }
  if (!done || !userStore.inLater(key)) return false;
  userStore.removeFromLater(key);
  return true;
}

export function leaveIfWatchedSoon(key: string): void {
  void leaveIfWatched(key).catch(() => undefined);
}
