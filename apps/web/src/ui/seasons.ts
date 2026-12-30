import { getVideoLang } from '../data/prefs';
import { tmdb } from '../data/lt';
import { fetchCanon, tmdbShape } from '../data/series';

interface SeasonEpisode { episode_number: number; name?: string; air_date?: string; still_path?: string; runtime?: number; overview?: string; [k: string]: unknown }
export interface SeasonData { episodes?: SeasonEpisode[]; name?: string; poster_path?: string; canonical: boolean; [k: string]: unknown }

export const canonical = (id: string | number) => fetchCanon(id, getVideoLang().tag);

export async function seasonEpisodes(id: string | number, n: number): Promise<SeasonData> {
  const c = await canonical(id);
  if (c) {
    const s = c.seasons.find((x) => x.number === n);
    return { episodes: s ? s.episodes.map(tmdbShape) as SeasonEpisode[] : [], name: s ? s.name : '', canonical: true };
  }
  const d = await tmdb<SeasonData>('tv/' + id + '/season/' + n);
  return { ...d, canonical: false };
}

export async function nextSeasonNumber(id: string | number, n: number) {
  const c = await canonical(id);
  if (!c) return n + 1;
  const after = c.seasons.filter((s) => s.number > n && s.episodes.length).map((s) => s.number);
  return after.length ? Math.min(...after) : null;
}
