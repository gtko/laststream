import { tmdb } from './lt';
import {
  deleteContinue, deleteFollow, deleteLibrary, deleteWatchLater, getWatchLater, putWatchLater, deleteRating, getContinue, getFollows, getRatings, putFollow, putRating, getLibrary, getTitleProgress, getWatched, putLibrary, putProgress, putWatched, UserApiError,
  type ContinueDto, type LibraryItemDto, type MediaKind, type ProfileDto, type ProgressWrite,
} from './userApi';
import { getWatchedTitles, type WatchedDto } from './userApi';
import { watchedTitleFromWire, type WatchedTitle } from './watchedHistory';
import type { FollowEntry, LibraryEntry, Profile, ProgressEntry, RatingEntry, UserStore, WatchedRef } from './userStore';
import { LocalUserStore, progressKey, watchedKey } from './userStore';
import { emitDataEvent, type DataKind } from './events';
import type { OwnProgress } from './ownSync';

const TMDB_IMG = 'https://image.tmdb.org/t/p/w342';
const refused = (err: unknown): boolean => err instanceof UserApiError && err.code !== 'network' && err.status > 0;

const kindOf = (t: 'movie' | 'tv'): MediaKind => (t === 'tv' ? 'series' : 'movie');
const typeOf = (k: MediaKind): 'movie' | 'tv' => (k === 'series' ? 'tv' : 'movie');
function watchedCountOf(type: string | undefined, res: WatchedDto): number {
  if (type !== 'tv') return res.movie ? 1 : 0;
  return (res.episodes ?? []).filter((e) => e.finished !== false && e.season > 0).length;
}
const WATCHED_BATCH = 500;
const chunkRefs = (list: WatchedRef[], size: number): WatchedRef[][] => {
  const out: WatchedRef[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

export function posterPathOf(url: string | null): string {
  const m = url ? /\/t\/p\/[^/]+(\/[^/?#]+)$/.exec(url) : null;
  return m?.[1] ?? '';
}
export const posterUrlOf = (path: string): string | null => (path ? TMDB_IMG + path : null);
export const followPosterUrl = (poster: string): string | null => (/^https?:\/\//.test(poster) ? poster : posterUrlOf(poster));

export function libraryFromDto(items: LibraryItemDto[]): LibraryEntry[] {
  return items
    .filter((i) => i.tmdbId != null)
    .map((i) => ({
      id: i.tmdbId as number,
      type: typeOf(i.type),
      title: i.title,
      poster: posterPathOf(i.poster),
      addedAt: Date.parse(i.addedAt) || 0,
    }));
}

export function profileFromDto(p: ProfileDto): Profile {
  return { id: p.id, name: p.name, avatarColor: p.avatarColor, avatar: p.avatar ?? null, isKid: p.isKid, kidMaxAge: p.kidMaxAge, hasPin: p.hasPin, allowedCatalogs: p.allowedCatalogs, isAdminProfile: p.isAdminProfile === true, isMainProfile: p.isMainProfile, ...(p.createdAt ? { createdAt: p.createdAt } : {}) };
}

export function shownInContinue(full: ProgressEntry, finished = false): ProgressEntry | null {
  const ratio = full.duration > 0 ? full.position / full.duration : 0;
  const done = finished || ratio > 0.95;
  if (!done) return ratio >= 0.02 ? full : null;
  return full.type === 'tv' ? { ...full, finished: true } : null;
}

export class ServerUserStore implements UserStore {
  private library: LibraryEntry[] = [];
  private later: LibraryEntry[] | null = [];
  private cont: ProgressEntry[] = [];
  private progress = new Map<string, ProgressEntry>();
  private local = new LocalUserStore();

  constructor(private profiles: Profile[], private active: Profile) {}

  async hydrate(): Promise<void> {
    const id = this.active.id;
    const [lib, cont] = await Promise.all([getLibrary(id), getContinue(id)]);
    this.library = libraryFromDto(lib.items);
    void this.resolveImported(lib.items);
    this.cont = await this.enrich(cont.items);
    await Promise.all([this.loadFollows(), this.loadRatings(), this.loadHistory(), this.fetchLater().then((l) => { this.later = l; })]);
  }

  async refresh(): Promise<boolean> {
    const before = this.writes;
    await this.settle();
    const id = this.active.id;
    const [lib, cont, watched, later] = await Promise.all([getLibrary(id), getContinue(id), this.fetchHistory(), this.fetchLater()]);
    const continueList = await this.enrich(cont.items);
    if (before !== this.writes) return false;
    this.library = libraryFromDto(lib.items);
    this.later = later;
    this.cont = this.withUnsynced(continueList);
    if (watched && !this.watchedInflight) this.adoptHistory(watched);
    emitDataEvent({ kind: 'remote' });
    return true;
  }

  private inflight = new Set<Promise<unknown>>();
  private unsynced = new Map<string, { profileId: string; body: ProgressWrite; shown: ProgressEntry | null }>();
  private seq = 0;
  private latestSeq = new Map<string, number>();

  private send<T>(p: Promise<T>): Promise<T> {
    this.inflight.add(p);
    const done = () => { this.inflight.delete(p); };
    p.then(done, done);
    return p;
  }

  private async settle(): Promise<void> {
    while (this.inflight.size) await Promise.allSettled(this.inflight);
    for (const [key, u] of [...this.unsynced]) {
      try {
        await putProgress(u.profileId, u.body);
        if (this.unsynced.get(key) === u) this.unsynced.delete(key);
      } catch {
      }
    }
  }

  private withUnsynced(list: ProgressEntry[]): ProgressEntry[] {
    if (!this.unsynced.size) return list;
    const out = list.filter((e) => !this.unsynced.has(e.key));
    for (const u of this.unsynced.values()) if (u.shown) out.push(u.shown);
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  private writes = 0;
  private changed(kind: DataKind, key?: string): void {
    this.writes += 1;
    emitDataEvent({ kind, key });
  }

  private listeners: Array<() => void> = [];
  subscribe(fn: () => void): void {
    this.listeners.push(fn);
  }
  private emit(): void {
    this.listeners.forEach((f) => f());
  }

  updateLibraryPoster(key: string, posterPath: string): void {
    const e = this.library.find((x) => `${x.type}:${x.id}` === key);
    if (!e || e.poster === posterPath) return;
    e.poster = posterPath;
    this.send(putLibrary(this.active.id, kindOf(e.type), e.id, { title: e.title || String(e.id), poster: posterUrlOf(posterPath) }).catch(() => undefined));
  }

  private async resolveImported(items: LibraryItemDto[]): Promise<void> {
    const todo = items.filter((i) => i.tmdbId == null && i.imdbId);
    const worker = async (): Promise<void> => {
      for (let i = todo.shift(); i; i = todo.shift()) {
        try {
          const found = await tmdb<any>(`find/${i.imdbId}`, { external_source: 'imdb_id' });
          const hit = i.type === 'series' ? found.tv_results?.[0] : found.movie_results?.[0];
          if (!hit) continue;
          const type = typeOf(i.type);
          const entry: LibraryEntry = { id: hit.id, type, title: i.title || hit.title || hit.name || '', poster: hit.poster_path || '', addedAt: Date.parse(i.addedAt) || 0 };
          if (!this.library.some((x) => x.id === entry.id && x.type === type)) this.library.push(entry);
          this.writes += 1;
          await this.send(putLibrary(this.active.id, i.type, entry.id, { title: entry.title || String(entry.id), poster: posterUrlOf(entry.poster), imdbId: i.imdbId ?? undefined }).catch(() => undefined));
          this.emit();
        } catch {
        }
      }
    };
    await Promise.all([worker(), worker()]);
  }

  private followsApi = true;
  private ratingsApi = true;

  private async loadFollows(): Promise<void> {
    try {
      const res = await getFollows(this.active.id);
      this.local.replaceFollows(res.items.filter((f) => f.tmdbId != null).map((f): FollowEntry => ({
        type: f.type === 'series' ? 'tv' : f.type, id: f.tmdbId, title: f.title || f.name || '', poster: posterPathOf(f.poster ?? null) || (f.poster ?? ''), addedAt: Date.parse(f.addedAt ?? '') || 0,
      })));
    } catch (err) {
      if (err instanceof UserApiError && err.status === 404) this.followsApi = false;
    }
  }

  private async loadRatings(): Promise<void> {
    try {
      const res = await getRatings(this.active.id);
      this.local.replaceRatings(res.items.filter((r) => r.tmdbId != null).map((r): RatingEntry => ({
        type: r.type === 'series' ? 'tv' : (r.type as 'movie'), id: r.tmdbId, title: r.title || '', year: String(r.year ?? ''), rating: r.rating, updatedAt: Date.parse(r.updatedAt ?? '') || 0,
      })));
    } catch (err) {
      if (err instanceof UserApiError && err.status === 404) this.ratingsApi = false;
    }
  }

  getFollows(type?: FollowEntry['type']): FollowEntry[] {
    return this.local.getFollows(type);
  }
  isFollowing(key: string): boolean {
    return this.local.isFollowing(key);
  }
  async setFollow(entry: Omit<FollowEntry, 'addedAt'>, follow: boolean): Promise<boolean> {
    const before = this.local.getFollows();
    await this.local.setFollow(entry, follow);
    if (!this.followsApi) return true;
    try {
      const kind = entry.type === 'tv' ? 'series' : entry.type;
      if (follow) await putFollow(this.active.id, kind, entry.id, { title: entry.title, poster: followPosterUrl(entry.poster) });
      else await deleteFollow(this.active.id, kind, entry.id);
      return true;
    } catch (err) {
      if (err instanceof UserApiError && err.status === 404) { this.followsApi = false; return true; }
      this.local.replaceFollows(before);
      return false;
    }
  }
  getRatings(): RatingEntry[] {
    return this.local.getRatings();
  }
  getRating(key: string): number | null {
    return this.local.getRating(key);
  }
  async setRating(entry: Omit<RatingEntry, 'updatedAt' | 'rating'>, rating: number | null): Promise<boolean> {
    const before = this.local.getRatings();
    if (!(await this.local.setRating(entry, rating))) return false;
    if (!this.ratingsApi) return true;
    try {
      const kind = entry.type === 'tv' ? 'series' : 'movie';
      if (rating === null) await deleteRating(this.active.id, kind, entry.id);
      else await putRating(this.active.id, kind, entry.id, { rating, title: entry.title, year: entry.year });
      return true;
    } catch (err) {
      if (err instanceof UserApiError && err.status === 404) { this.ratingsApi = false; return true; }
      this.local.replaceRatings(before);
      return false;
    }
  }

  private async enrich(items: ContinueDto[]): Promise<ProgressEntry[]> {
    const out = await Promise.all(items.filter((c) => c.tmdbId != null).slice(0, 12).map(async (c): Promise<ProgressEntry | null> => {
      const type = typeOf(c.type);
      try {
        const raw = await tmdb<any>(`${type}/${c.tmdbId}`);
        const ratio = c.durationSec ? c.positionSec / c.durationSec : 0;
        return {
          key: `${type}:${c.tmdbId}`, type, id: c.tmdbId as number,
          title: raw.title || raw.name || '', poster: raw.poster_path || '', backdrop: raw.backdrop_path || '',
          season: c.season ?? undefined, episode: c.episode ?? undefined,
          position: c.positionSec, duration: c.durationSec ?? 0, updatedAt: Date.parse(c.updatedAt) || 0,
          suggested: c.suggested || undefined,
          finished: type === 'tv' && ratio > 0.95 ? true : undefined,
        };
      } catch {
        return null;
      }
    }));
    return out.filter((e): e is ProgressEntry => e !== null);
  }

  private history: Map<string, WatchedTitle> | null = null;
  private watchedTitlesApi = true;
  private watchedInflight = 0;

  private async fetchHistory(): Promise<WatchedTitle[] | null> {
    if (!this.watchedTitlesApi) return null;
    try {
      const res = await getWatchedTitles(this.active.id);
      return res.items.map(watchedTitleFromWire).filter((t): t is WatchedTitle => t !== null);
    } catch (err) {
      if (err instanceof UserApiError && err.status === 404) this.watchedTitlesApi = false;
      return null;
    }
  }

  private async loadHistory(): Promise<void> {
    const list = await this.fetchHistory();
    if (list) this.adoptHistory(list);
  }

  private adoptHistory(list: WatchedTitle[]): void {
    this.history = new Map(list.map((t) => [t.key, t]));
    for (const t of list) if (t.type === 'movie' && !this.local.isWatched(t.key)) this.local.applyWatched(t.key, null, true);
  }

  watchedTitles(): WatchedTitle[] {
    return this.history ? [...this.history.values()] : this.local.watchedTitles();
  }

  watchedTitle(key: string): WatchedTitle | null {
    return this.history ? this.history.get(key) ?? null : this.local.watchedTitle(key);
  }

  private applyHistoryCount(key: string, count: number, now = false): void {
    if (!this.history) return;
    if (count <= 0) {
      this.history.delete(key);
      return;
    }
    const cur = this.history.get(key);
    const [type, id] = key.split(':');
    this.history.set(key, { key, type: type === 'tv' ? 'tv' : 'movie', id: Number(id), watched: count, lastWatchedAt: now ? Date.now() : cur?.lastWatchedAt ?? 0 });
  }

  private patchHistory(key: string, episodes: WatchedRef[] | null, watched: boolean): void {
    if (!this.history) return;
    if (!key.startsWith('tv:')) {
      this.applyHistoryCount(key, watched ? 1 : 0, watched);
      return;
    }
    if (!episodes) return;
    const real = episodes.filter((e) => e.season > 0);
    const cur = this.history.get(key)?.watched ?? 0;
    const next = watched
      ? cur + Math.max(0, real.length - real.filter((e) => this.local.isWatched(key, e.season, e.episode)).length)
      : Math.max(0, cur - real.length);
    this.applyHistoryCount(key, next, watched);
  }

  private async reconcileWatched(key: string): Promise<void> {
    if (!this.watchedApi) return;
    while (this.inflight.size) await Promise.allSettled(this.inflight);
    const [type, id] = key.split(':');
    try {
      const res = await getWatched(this.active.id, type === 'tv' ? 'series' : 'movie', Number(id));
      const count = watchedCountOf(type, res);
      if (type !== 'tv') this.local.applyWatched(key, null, count > 0);
      this.applyHistoryCount(key, count);
    } catch (err) {
      if (err instanceof UserApiError && err.status === 404) this.watchedApi = false;
    }
    emitDataEvent({ kind: 'watched', key });
  }

  async setWatched(key: string, episodes: WatchedRef[] | null, watched: boolean): Promise<boolean> {
    const before = this.history?.get(key) ?? null;
    this.patchHistory(key, episodes, watched);
    this.watchedInflight += 1;
    let ok = false;
    try {
      ok = await this.sendWatched(key, episodes, watched);
      return ok;
    } finally {
      this.watchedInflight -= 1;
      if (!ok && this.history) {
        if (before) this.history.set(key, before);
        else this.history.delete(key);
        emitDataEvent({ kind: 'watched', key });
      }
      void this.reconcileWatched(key);
    }
  }

  getLibrary(): LibraryEntry[] {
    return this.library.map((e) => ({ ...e }));
  }
  inLibrary(key: string): boolean {
    return this.library.some((e) => `${e.type}:${e.id}` === key);
  }
  addToLibrary(entry: Omit<LibraryEntry, 'addedAt'> & { addedAt?: number }): void {
    if (this.inLibrary(`${entry.type}:${entry.id}`)) return;
    const added: LibraryEntry = { ...entry, addedAt: entry.addedAt ?? Date.now() };
    this.library.push(added);
    const key = `${entry.type}:${entry.id}`;
    const pid = this.active.id;
    this.send(putLibrary(pid, kindOf(entry.type), entry.id, { title: entry.title || String(entry.id), poster: posterUrlOf(entry.poster) }).catch((err) => {
      if (refused(err) && this.active.id === pid && this.library.includes(added)) {
        this.library = this.library.filter((x) => x !== added);
        this.changed('library', key);
      }
    }));
    this.changed('library', key);
  }
  async addToLibraryNow(entry: LibraryEntry, profileId: string): Promise<void> {
    await this.send(putLibrary(profileId, kindOf(entry.type), entry.id, { title: entry.title || String(entry.id), poster: posterUrlOf(entry.poster) }));
    if (!this.inLibrary(`${entry.type}:${entry.id}`)) this.library.push(entry);
    this.changed('library', `${entry.type}:${entry.id}`);
  }
  removeFromLibrary(key: string): void {
    const e = this.library.find((x) => `${x.type}:${x.id}` === key);
    if (!e) return;
    this.library = this.library.filter((x) => x !== e);
    const pid = this.active.id;
    this.send(deleteLibrary(pid, kindOf(e.type), e.id).catch((err) => {
      if (refused(err) && this.active.id === pid && !this.inLibrary(key)) {
        this.library = [...this.library, e];
        this.changed('library', key);
      }
    }));
    this.changed('library', key);
  }
  private async fetchLater(): Promise<LibraryEntry[] | null> {
    try {
      return libraryFromDto((await getWatchLater(this.active.id)).items);
    } catch (err) {
      return err instanceof UserApiError && err.status === 404 ? null : this.later;
    }
  }
  getLater(): LibraryEntry[] {
    return this.later ? this.later.map((e) => ({ ...e })) : this.local.getLater();
  }
  inLater(key: string): boolean {
    return this.later ? this.later.some((e) => `${e.type}:${e.id}` === key) : this.local.inLater(key);
  }
  removeFromLater(key: string): void {
    if (!this.later) return this.local.removeFromLater(key);
    const e = this.later.find((x) => `${x.type}:${x.id}` === key);
    if (!e) return;
    this.later = this.later.filter((x) => x !== e);
    const pid = this.active.id;
    this.send(deleteWatchLater(pid, kindOf(e.type), e.id).catch((err) => {
      if (refused(err) && this.active.id === pid && this.later && !this.inLater(key)) {
        this.later = [...this.later, e];
        this.changed('later', key);
      }
    }));
    this.changed('later', key);
  }
  toggleLater(entry: Omit<LibraryEntry, 'addedAt'>): boolean {
    const key = `${entry.type}:${entry.id}`;
    if (!this.later) return this.local.toggleLater(entry);
    if (this.inLater(key)) {
      this.removeFromLater(key);
      return false;
    }
    const added: LibraryEntry = { ...entry, addedAt: Date.now() };
    this.later = [...this.later, added];
    const pid = this.active.id;
    this.send(putWatchLater(pid, kindOf(entry.type), entry.id, { title: entry.title || String(entry.id), poster: posterUrlOf(entry.poster) }).catch((err) => {
      if (refused(err) && this.active.id === pid && this.later && this.later.includes(added)) {
        this.later = this.later.filter((x) => x !== added);
        this.changed('later', key);
      }
    }));
    this.changed('later', key);
    return true;
  }

  toggleLibrary(entry: Omit<LibraryEntry, 'addedAt'>): boolean {
    const key = `${entry.type}:${entry.id}`;
    if (this.inLibrary(key)) {
      this.removeFromLibrary(key);
      return false;
    }
    this.addToLibrary(entry);
    return true;
  }

  getProgress(key: string, season?: number, episode?: number): ProgressEntry | null {
    return this.progress.get(progressKey(key, season, episode)) ?? null;
  }
  async loadProgress(key: string): Promise<void> {
    const [type, id] = key.split(':');
    try {
      const res = await getTitleProgress(this.active.id, type === 'tv' ? 'series' : 'movie', Number(id));
      res.items.forEach((p) => {
        const e = (this.cont.find((c) => c.key === key) || ({} as Partial<ProgressEntry>));
        this.progress.set(progressKey(key, p.season ?? undefined, p.episode ?? undefined), {
          key, type: type as 'movie' | 'tv', id: Number(id), title: e.title || '', poster: e.poster || '',
          season: p.season ?? undefined, episode: p.episode ?? undefined, position: p.positionSec, duration: p.durationSec, updatedAt: 0,
        });
      });
    } catch {
    }
  }
  setProgress(entry: Omit<ProgressEntry, 'updatedAt'>): void {
    const full: ProgressEntry = { ...entry, updatedAt: Date.now() };
    const prev = this.progress.get(progressKey(entry.key, entry.season, entry.episode));
    this.progress.set(progressKey(entry.key, entry.season, entry.episode), full);
    this.cont = this.cont.filter((c) => c.key !== entry.key);
    const ratio = entry.duration > 0 ? entry.position / entry.duration : 0;
    if (ratio > 0.95 && !(prev && prev.duration > 0 && prev.position / prev.duration > 0.95)) {
      if (entry.type === 'movie') this.applyHistoryCount(entry.key, 1, true);
      void this.reconcileWatched(entry.key);
    }
    const shown = shownInContinue(full);
    if (shown) this.cont.unshift(shown);
    const seq = ++this.seq;
    this.latestSeq.set(entry.key, seq);
    this.unsynced.delete(entry.key);
    const profileId = this.active.id;
    const body: ProgressWrite = {
      type: kindOf(entry.type), tmdbId: entry.id, season: entry.season, episode: entry.episode,
      positionSec: Math.floor(entry.position), durationSec: Math.floor(entry.duration),
    };
    this.sentPos.set(progressKey(entry.key, entry.season, entry.episode), body.positionSec);
    this.send(putProgress(profileId, body).catch(() => {
      if (this.latestSeq.get(entry.key) === seq) this.unsynced.set(entry.key, { profileId, body, shown });
    }));
    this.changed('progress', entry.key);
  }
  private sentPos = new Map<string, number>();

  applyRemoteProgress(item: OwnProgress): boolean {
    const type = typeOf(item.type);
    const key = `${type}:${item.tmdbId}`;
    const season = item.season ?? undefined;
    const episode = item.episode ?? undefined;
    const pk = progressKey(key, season, episode);
    if (this.sentPos.get(pk) === item.positionSec || this.unsynced.has(key)) return false;
    const known = this.cont.find((c) => c.key === key) ?? this.progress.get(pk);
    if (!known?.title) {
      void this.refresh().catch(() => undefined);
      return false;
    }
    const full: ProgressEntry = {
      key, type, id: item.tmdbId, title: known.title, poster: known.poster, backdrop: known.backdrop, season, episode,
      position: item.positionSec, duration: item.durationSec, updatedAt: Date.parse(item.updatedAt) || Date.now(),
    };
    this.progress.set(pk, full);
    this.cont = this.cont.filter((c) => c.key !== key);
    const shown = shownInContinue(full, item.finished);
    if (shown) this.cont.unshift(shown);
    this.changed('progress', key);
    return true;
  }

  hideRemoteContinue(key: string): boolean {
    if (!this.cont.some((c) => c.key === key)) return false;
    this.cont = this.cont.filter((c) => c.key !== key);
    this.unsynced.delete(key);
    this.changed('continue', key);
    return true;
  }

  continueWatching(limit = Infinity): ProgressEntry[] {
    return this.cont.slice(0, limit);
  }
  private continueApi = true;
  private hidden: ProgressEntry[] = [];
  async hideContinue(key: string): Promise<boolean> {
    const entry = this.cont.find((c) => c.key === key);
    if (!entry) return true;
    this.cont = this.cont.filter((c) => c.key !== key);
    this.unsynced.delete(key);
    this.hidden.push(entry);
    this.changed('continue', key);
    if (!this.continueApi) return true;
    const [type, id] = key.split(':');
    try {
      await this.send(deleteContinue(this.active.id, kindOf(type as 'movie' | 'tv'), Number(id)));
    } catch (err) {
      if (err instanceof UserApiError && err.status === 404) { this.continueApi = false; return true; }
      this.cont.unshift(entry);
      this.hidden = this.hidden.filter((h) => h !== entry);
      this.changed('continue', key);
      return false;
    }
    return true;
  }
  async showContinue(key: string): Promise<void> {
    const entry = this.hidden.find((h) => h.key === key);
    if (!entry) return;
    this.hidden = this.hidden.filter((h) => h !== entry);
    this.cont.unshift(entry);
    this.changed('continue', key);
  }

  getSeen(): string[] {
    return this.local.getSeen();
  }
  isSeen(k: string): boolean {
    return this.local.isSeen(k);
  }
  toggleSeen(k: string): boolean {
    return this.local.toggleSeen(k);
  }

  private watchedApi = true;

  isWatched(key: string, season?: number, episode?: number): boolean {
    return this.local.isWatched(key, season, episode);
  }
  watchedEpisodes(key: string): WatchedRef[] {
    return this.local.watchedEpisodes(key);
  }
  async loadWatched(key: string): Promise<void> {
    if (!this.watchedApi) return;
    const [type, id] = key.split(':');
    try {
      const res = await getWatched(this.active.id, type === 'tv' ? 'series' : 'movie', Number(id));
      if (type === 'tv') {
        const before = this.local.watchedEpisodes(key);
        if (before.length) this.local.applyWatched(key, before, false);
        const done = (res.episodes ?? []).filter((e) => e.finished !== false);
        if (done.length) this.local.applyWatched(key, done.map((e) => ({ season: e.season, episode: e.episode })), true);
      } else {
        this.local.applyWatched(key, null, !!res.movie);
      }
      this.applyHistoryCount(key, watchedCountOf(type, res));
    } catch (err) {
      if (err instanceof UserApiError && err.status === 404) this.watchedApi = false;
    }
  }
  private async sendWatched(key: string, episodes: WatchedRef[] | null, watched: boolean): Promise<boolean> {
    const refs = episodes ?? [];
    const keys = episodes ? refs.map((e) => watchedKey(key, e.season, e.episode)) : [key];
    const before = keys.filter((k) => this.local.getSeen().includes(k));
    this.local.applyWatched(key, episodes, watched);
    this.changed('watched', key);
    if (!this.watchedApi) return true;
    const [type, id] = key.split(':');
    const kind = kindOf(type as 'movie' | 'tv');
    const parts: Array<WatchedRef[] | undefined> = episodes && episodes.length > WATCHED_BATCH ? chunkRefs(episodes, WATCHED_BATCH) : [episodes ?? undefined];
    const sent: WatchedRef[][] = [];
    try {
      for (const part of parts) {
        await putWatched(this.active.id, { type: kind, tmdbId: Number(id), episodes: part, watched });
        if (part) sent.push(part);
      }
      return true;
    } catch (err) {
      if (err instanceof UserApiError && err.status === 404) { this.watchedApi = false; return true; }
      console.warn('[laststream] vu : écriture refusée par lastAddon', err);
      const was = new Set(before);
      keys.forEach((k, i) => {
        const e = episodes ? refs[i] : null;
        this.local.applyWatched(key, e ? [e] : null, was.has(k));
      });
      for (const part of sent) {
        const undo = part.filter((e) => was.has(watchedKey(key, e.season, e.episode)) !== watched);
        if (undo.length) await putWatched(this.active.id, { type: kind, tmdbId: Number(id), episodes: undo, watched: !watched }).catch(() => undefined);
      }
      this.changed('watched', key);
      return false;
    }
  }

  getProfiles(): Profile[] {
    return this.profiles;
  }
  currentProfile(): Profile {
    return this.active;
  }
  setProfile(id: string): void {
    const p = this.profiles.find((x) => x.id === id);
    if (p) this.active = p;
  }
}
