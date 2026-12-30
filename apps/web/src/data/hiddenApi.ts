import type { HiddenBackend, HiddenEntry } from './homeFilters';
import { HIDDEN_PAGE, listHidden, putHidden, removeHidden, type HiddenItemDto } from './socialApi';

const MAX_PAGES = 60;

function toEntry(i: HiddenItemDto): HiddenEntry | null {
  if (!/^(movie|tv):\d+$/.test(i.key)) return null;
  return { key: i.key, title: i.title ?? '', poster: i.poster ?? '', addedAt: Number.isFinite(i.addedAt) ? i.addedAt : 0 };
}

export const apiHiddenBackend: HiddenBackend = {
  async load(profileId) {
    const out: HiddenEntry[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await listHidden(profileId, { limit: HIDDEN_PAGE, cursor });
      for (const item of res.items) {
        const e = toEntry(item);
        if (e) out.push(e);
      }
      if (!res.nextCursor) break;
      cursor = res.nextCursor;
    }
    return out.reverse();
  },
  async put(profileId, entries) {
    await putHidden(profileId, entries.map((e) => ({ key: e.key, title: e.title, ...(e.poster ? { poster: e.poster } : {}), addedAt: e.addedAt })));
    return true;
  },
  async remove(profileId, keys) {
    await removeHidden(profileId, keys);
    return true;
  },
};
