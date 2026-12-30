import { userStore } from '../data/userStore';
import { state } from './state';

export function directPlayRequest(key: string) {
  const it = state.byKey.get(key);
  if (!it) return null;
  let season: number | null | undefined = null;
  let episode: number | null | undefined = null;
  if (it.type === 'tv') {
    const cont = userStore.continueWatching().find((e) => e.type === 'tv' && e.id === it.id && e.season != null);
    season = cont ? cont.season : 1;
    episode = cont ? cont.episode : 1;
  }
  return { type: it.type, id: String(it.id), name: it.name, season, episode, key };
}
