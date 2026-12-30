import { addonTitleKey } from '../data/addonUserStore';
import type { AddonVideo } from '../sources/addonSources';

export interface AddonPlayback {
  key: string;
  base: string;
  type: string;
  id: string;
  title: string;
  videos?: AddonVideo[];
}

interface MaybeAddonRequest {
  addon?: Partial<AddonPlayback> | null;
}

export function addonOf(req: MaybeAddonRequest | null | undefined): AddonPlayback | null {
  const a = req?.addon;
  if (!a || typeof a.key !== 'string' || !a.key || typeof a.base !== 'string' || !a.base) return null;
  return { key: a.key, base: a.base, type: a.type ?? '', id: a.id ?? '', title: a.title ?? '', ...(Array.isArray(a.videos) ? { videos: a.videos } : {}) };
}

export const addonProgressKey = (a: Pick<AddonPlayback, 'type' | 'id'>): string => addonTitleKey(a.type, a.id);

export function numberedVideos(videos: readonly AddonVideo[] | undefined): Array<AddonVideo & { season: number; episode: number }> {
  const list = (videos ?? []).filter((v): v is AddonVideo & { season: number; episode: number } =>
    typeof v.season === 'number' && v.season > 0 && typeof v.episode === 'number' && v.episode > 0);
  return list.sort((a, b) => a.season - b.season || a.episode - b.episode);
}

export function addonVideoOf(videos: readonly AddonVideo[] | undefined, season: number, episode: number): AddonVideo | undefined {
  return numberedVideos(videos).find((v) => v.season === season && v.episode === episode);
}

export function addonNextEpisode(videos: readonly AddonVideo[] | undefined, cur: { season?: number | null; episode?: number | null }): { season: number; episode: number } | null {
  if (cur.season == null || cur.episode == null) return null;
  const list = numberedVideos(videos);
  const i = list.findIndex((v) => v.season === cur.season && v.episode === cur.episode);
  const next = i >= 0 ? list[i + 1] : undefined;
  return next ? { season: next.season, episode: next.episode } : null;
}

export function addonStreamIdOf(req: MaybeAddonRequest & { streamId?: string | null }): string {
  return (typeof req.streamId === 'string' && req.streamId) || addonOf(req)?.id || '';
}

export function addonResumeSource(
  saved: { t: number; d: number; episode?: { season: number; episode: number } } | null,
  cur: { season?: number | null; episode?: number | null },
): { position: number; duration: number } | null {
  if (!saved) return null;
  if (cur.season != null && (saved.episode?.season !== cur.season || saved.episode?.episode !== cur.episode)) return null;
  return { position: saved.t, duration: saved.d };
}
