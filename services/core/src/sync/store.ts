import type { SqlDb, SqlRow } from '../user/sql.js';
import {
  markWatchedRows,
  type LibraryWrite,
  type MediaType,
  type ProgressWrite,
  titleRef,
  type WatchedWrite,
} from '../user/store.js';
import { parseOptions, parseState, type SyncLinkRecord, type SyncOptions, type SyncService, type SyncState } from './types.js';

/** Accès SQL de la synchro Trakt / Simkl (table profile_sync, écritures en lot). Appelé par UserStore. */

function toLink(row: SqlRow): SyncLinkRecord {
  const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);
  const json = (v: unknown): unknown => {
    try {
      return JSON.parse(String(v ?? '{}'));
    } catch {
      return {};
    }
  };
  return {
    profileId: String(row.profile_id),
    service: String(row.service) as SyncService,
    sealed: String(row.sealed),
    username: text(row.username),
    options: parseOptions(json(row.options)),
    state: parseState(json(row.state)),
    lastSyncAt: text(row.last_sync_at),
    lastError: text(row.last_error),
    connectedAt: String(row.connected_at),
    updatedAt: String(row.updated_at),
  };
}

export function syncLink(db: SqlDb, profileId: string, service: SyncService): SyncLinkRecord | undefined {
  const row = db.prepare('SELECT * FROM profile_sync WHERE profile_id = ? AND service = ?').get(profileId, service);
  return row === undefined ? undefined : toLink(row);
}

export function syncLinks(db: SqlDb, profileId: string): SyncLinkRecord[] {
  return db.prepare('SELECT * FROM profile_sync WHERE profile_id = ? ORDER BY service').all(profileId).map(toLink);
}

export interface SyncLinkWrite {
  profileId: string;
  service: SyncService;
  sealed: string;
  username: string | null;
  options: SyncOptions;
  now: string;
}

/** Lie (ou relie) un compte : nouveaux jetons, état remis à zéro (la première synchro refait l'union des deux côtés). */
export function saveSyncLink(db: SqlDb, w: SyncLinkWrite): void {
  db.prepare(
    `INSERT INTO profile_sync (profile_id, service, sealed, username, options, state, last_sync_at, last_error, connected_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '{}', NULL, NULL, ?, ?)
     ON CONFLICT(profile_id, service) DO UPDATE SET
       sealed = excluded.sealed, username = excluded.username, options = excluded.options, state = '{}',
       last_sync_at = NULL, last_error = NULL, run_until = NULL, scrobble = NULL, connected_at = excluded.connected_at, updated_at = excluded.updated_at`,
  ).run(w.profileId, w.service, w.sealed, w.username, JSON.stringify(w.options), w.now, w.now);
}

export interface SyncLinkPatch {
  sealed?: string;
  username?: string | null;
  options?: SyncOptions;
  state?: SyncState;
  lastSyncAt?: string | null;
  lastError?: string | null;
}

/** Met à jour un lien existant ; false s'il n'existe plus (délié entre-temps). */
export function patchSyncLink(db: SqlDb, profileId: string, service: SyncService, patch: SyncLinkPatch, now: string): boolean {
  const sets: string[] = ['updated_at = ?'];
  const params: (string | null)[] = [now];
  if (patch.sealed !== undefined) { sets.push('sealed = ?'); params.push(patch.sealed); }
  if (patch.username !== undefined) { sets.push('username = ?'); params.push(patch.username); }
  if (patch.options !== undefined) { sets.push('options = ?'); params.push(JSON.stringify(patch.options)); }
  if (patch.state !== undefined) { sets.push('state = ?'); params.push(JSON.stringify(patch.state)); }
  if (patch.lastSyncAt !== undefined) { sets.push('last_sync_at = ?'); params.push(patch.lastSyncAt); }
  if (patch.lastError !== undefined) { sets.push('last_error = ?'); params.push(patch.lastError); }
  const res = db.prepare(`UPDATE profile_sync SET ${sets.join(', ')} WHERE profile_id = ? AND service = ?`).run(...params, profileId, service);
  return Number(res.changes) > 0;
}

/** Prend le bail de synchro (jusqu'à `until`) ; false si une autre synchro le tient encore. */
export function claimSyncRun(db: SqlDb, profileId: string, service: SyncService, now: string, until: string): boolean {
  const res = db
    .prepare('UPDATE profile_sync SET run_until = ? WHERE profile_id = ? AND service = ? AND (run_until IS NULL OR run_until < ?)')
    .run(until, profileId, service, now);
  return Number(res.changes) > 0;
}

export function releaseSyncRun(db: SqlDb, profileId: string, service: SyncService): void {
  db.prepare('UPDATE profile_sync SET run_until = NULL WHERE profile_id = ? AND service = ?').run(profileId, service);
}

/** Dernier scrobble : clé du titre (type, id, saison, épisode) et date en ms. */
export interface ScrobbleMark {
  key: string;
  at: number;
}

export function scrobbleMark(db: SqlDb, profileId: string, service: SyncService): ScrobbleMark | undefined {
  const row = db.prepare('SELECT scrobble FROM profile_sync WHERE profile_id = ? AND service = ?').get(profileId, service);
  try {
    const v: unknown = JSON.parse(String(row?.scrobble ?? 'null'));
    if (typeof v === 'object' && v !== null && typeof (v as ScrobbleMark).key === 'string' && typeof (v as ScrobbleMark).at === 'number') return v as ScrobbleMark;
  } catch { /* colonne vide ou illisible */ }
  return undefined;
}

export function setScrobbleMark(db: SqlDb, profileId: string, service: SyncService, mark: ScrobbleMark | null): void {
  db.prepare('UPDATE profile_sync SET scrobble = ? WHERE profile_id = ? AND service = ?').run(mark === null ? null : JSON.stringify(mark), profileId, service);
}

export function deleteSyncLink(db: SqlDb, profileId: string, service: SyncService): boolean {
  return Number(db.prepare('DELETE FROM profile_sync WHERE profile_id = ? AND service = ?').run(profileId, service).changes) > 0;
}

// ---------- Données du profil vues par la synchro ----------

/** Une ligne de progression, sous la forme utile à la fusion. */
export interface SyncProgressRow {
  type: MediaType;
  tmdbId: number | null;
  imdbId: string | null;
  season: number;
  episode: number;
  positionSec: number;
  durationSec: number;
  updatedAt: string;
  finished: boolean;
}

export interface SyncLibraryRow {
  type: MediaType;
  tmdbId: number | null;
  imdbId: string | null;
  title: string;
  addedAt: string;
}

/** Tout ce que la fusion lit du profil, en un seul appel (un seul aller-retour vers le Durable Object). */
export interface SyncLocalData {
  /** Liste « À regarder plus tard » (table watch_later_items), pendant de la watchlist / du « Plan to Watch ». */
  library: SyncLibraryRow[];
  progress: SyncProgressRow[];
}

export function syncLocalData(db: SqlDb, profileId: string): SyncLocalData {
  const library = db
    .prepare('SELECT type, tmdb_id, imdb_id, title, added_at FROM watch_later_items WHERE profile_id = ? AND removed = 0')
    .all(profileId)
    .map((r) => ({
      type: r.type as MediaType,
      tmdbId: r.tmdb_id === null ? null : Number(r.tmdb_id),
      imdbId: typeof r.imdb_id === 'string' ? r.imdb_id : null,
      title: String(r.title),
      addedAt: String(r.added_at),
    }));
  const progress = db
    .prepare('SELECT type, tmdb_id, imdb_id, season, episode, position_sec, duration_sec, updated_at, finished FROM progress WHERE profile_id = ?')
    .all(profileId)
    .map((r) => ({
      type: r.type as MediaType,
      tmdbId: r.tmdb_id === null ? null : Number(r.tmdb_id),
      imdbId: typeof r.imdb_id === 'string' ? r.imdb_id : null,
      season: Number(r.season),
      episode: Number(r.episode),
      positionSec: Number(r.position_sec),
      durationSec: Number(r.duration_sec),
      updatedAt: String(r.updated_at),
      finished: Number(r.finished) === 1,
    }));
  return { library, progress };
}

/** Écritures venues du service, appliquées au profil en une transaction. */
export interface SyncLocalWrites {
  watched: Omit<WatchedWrite, 'profileId'>[];
  /** Ajouts et retraits dans « À regarder plus tard » (watch_later_items). */
  libraryAdd: Omit<LibraryWrite, 'profileId'>[];
  libraryRemove: { type: MediaType; tmdbId: number | null; imdbId: string | null }[];
  /** Lectures en pause sur le service : n'écrase jamais une progression plus récente (règle de upsertProgress). */
  progress: Omit<ProgressWrite, 'profileId' | 'country'>[];
}

export function applySyncWrites(db: SqlDb, profileId: string, writes: SyncLocalWrites): void {
  for (const w of writes.watched) markWatchedRows(db, { ...w, profileId });
  const add = db.prepare(
    `INSERT INTO watch_later_items (profile_id, type, title_ref, tmdb_id, imdb_id, title, poster, added_at, removed)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
     ON CONFLICT(profile_id, type, title_ref) DO UPDATE SET
       tmdb_id = COALESCE(excluded.tmdb_id, watch_later_items.tmdb_id),
       imdb_id = COALESCE(excluded.imdb_id, watch_later_items.imdb_id),
       added_at = CASE WHEN watch_later_items.removed = 1 THEN excluded.added_at ELSE watch_later_items.added_at END,
       removed = 0`,
  );
  for (const w of writes.libraryAdd) {
    add.run(profileId, w.type, titleRef(w.tmdbId, w.imdbId), w.tmdbId, w.imdbId, w.title, w.poster, w.addedAt);
  }
  const remove = db.prepare('UPDATE watch_later_items SET removed = 1 WHERE profile_id = ? AND type = ? AND title_ref = ?');
  for (const w of writes.libraryRemove) remove.run(profileId, w.type, titleRef(w.tmdbId, w.imdbId));
  const progress = db.prepare(
    `INSERT INTO progress (profile_id, type, title_ref, tmdb_id, imdb_id, season, episode, position_sec, duration_sec, updated_at, finished, manual)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)
     ON CONFLICT(profile_id, type, title_ref, season, episode) DO UPDATE SET
       position_sec = excluded.position_sec,
       duration_sec = excluded.duration_sec,
       updated_at = excluded.updated_at
     WHERE excluded.updated_at > progress.updated_at AND progress.finished = 0`,
  );
  for (const w of writes.progress) {
    progress.run(profileId, w.type, titleRef(w.tmdbId, w.imdbId), w.tmdbId, w.imdbId, w.season, w.episode, w.positionSec, w.durationSec, w.updatedAt);
  }
}
