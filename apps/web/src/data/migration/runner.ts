import { LastAddonError } from '../errors';
import { UserApiError } from '../userApi';
import { rememberWatchDate, tagAnime } from './profileMarks';
import { NotFound, type Resolver, type VideoLister } from './resolve';
import type { MigrationSink, ResolvedTitle } from './sink';
import {
  LIST_NAME, SOURCE_LABEL,
  type ItemResult, type ItemStatus, type MigrationAction, type MigrationBundle, type MigrationItem, type MigrationList, type MigrationSource,
} from './types';
import { decodeWatched, type Inflate } from './watchedBitfield';
import { t as tr, intlLocale } from '../../i18n';

const JOB_PREFIX = 'laststream.migration.job:';
const SAVE_EVERY = 20;

type JobStatus = 'running' | 'paused' | 'done';

export interface MigrationJob {
  v: 1;
  source: MigrationSource;
  profileId: string;
  startedAt: number;
  finishedAt?: number;
  status: JobStatus;
  pausedReason?: string;
  items: MigrationItem[];
  results: Record<string, { s: ItemStatus; r?: string }>;
  lists: Partial<Record<MigrationList, string>>;
}

const ORDER: Record<MigrationAction, number> = { library: 0, list: 1, watched: 2, progress: 3 };

export function createJob(bundle: Pick<MigrationBundle, 'source' | 'items'>, profileId: string, now = Date.now()): MigrationJob {
  const seen = new Set<string>();
  const items = bundle.items.filter((i) => (seen.has(i.uid) ? false : (seen.add(i.uid), true)));
  items.sort((a, b) => ORDER[a.action] - ORDER[b.action]);
  return { v: 1, source: bundle.source, profileId, startedAt: now, status: 'running', items, results: {}, lists: {} };
}

export function loadJob(profileId: string): MigrationJob | null {
  try {
    const raw: unknown = JSON.parse(globalThis.localStorage?.getItem(JOB_PREFIX + profileId) || 'null');
    if (!raw || typeof raw !== 'object') return null;
    const j = raw as MigrationJob;
    return j.v === 1 && Array.isArray(j.items) && j.results && typeof j.results === 'object' ? j : null;
  } catch {
    return null;
  }
}

export function saveJob(job: MigrationJob): void {
  try { globalThis.localStorage?.setItem(JOB_PREFIX + job.profileId, JSON.stringify(job)); } catch {}
}

export function clearJob(profileId: string): void {
  try { globalThis.localStorage?.removeItem(JOB_PREFIX + profileId); } catch {}
}

export interface MigrationReport {
  source: MigrationSource;
  total: number;
  done: number;
  ok: number;
  skipped: number;
  failed: number;
  byAction: Record<MigrationAction, number>;
  problems: ItemResult[];
}

export function reportOf(job: MigrationJob): MigrationReport {
  const byAction: Record<MigrationAction, number> = { library: 0, list: 0, watched: 0, progress: 0 };
  const problems: ItemResult[] = [];
  let ok = 0;
  let skipped = 0;
  let failed = 0;
  for (const it of job.items) {
    const r = job.results[it.uid];
    if (!r) continue;
    if (r.s === 'ok') { ok += 1; byAction[it.action] += 1; } else {
      if (r.s === 'skipped') skipped += 1; else failed += 1;
      problems.push({ uid: it.uid, status: r.s, action: it.action, title: it.title, ...(r.r ? { reason: r.r } : {}) });
    }
  }
  return { source: job.source, total: job.items.length, done: ok + skipped + failed, ok, skipped, failed, byAction, problems };
}

export function reportText(rep: MigrationReport, at = Date.now()): string {
  const lines = [
    tr('Import {v} vers Laststream, {v2}', { v: SOURCE_LABEL[rep.source], v2: new Date(at).toLocaleString(intlLocale()) }),
    tr('Réussis : {ok} · Ignorés : {skipped} · Échoués : {failed} (sur {total})', { ok: rep.ok, skipped: rep.skipped, failed: rep.failed, total: rep.total }),
    '',
  ];
  for (const p of rep.problems) lines.push((p.status === 'skipped' ? tr('Ignoré') : tr('Échec')) + ' · ' + p.title + ' · ' + (p.reason || tr('raison inconnue')));
  return lines.join('\n');
}

export function isTransient(err: unknown): boolean {
  if (err instanceof UserApiError) return err.status === 0 || err.status === 429 || err.status >= 500;
  if (err instanceof LastAddonError) return err.kind === 'network' || (err.status ?? 0) >= 500 || err.status === 429;
  if (err instanceof TypeError || (err instanceof Error && err.name === 'AbortError')) return true;
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function reasonOf(err: unknown): string {
  if (err instanceof NotFound) return err.message;
  if (err instanceof UserApiError) {
    if (err.status === 403) return tr('Refusé par le serveur : ce profil ne peut pas modifier ces données');
    if (err.status === 404) return tr('Fonction absente du serveur Laststream');
    if (err.status === 400 || err.status === 422) return tr('Refusé par le serveur : donnée invalide');
    return tr('Refusé par le serveur ({code})', { code: err.code });
  }
  if (err instanceof LastAddonError) return tr('Recherche TMDB impossible : {message}', { message: err.message });
  return err instanceof Error && err.message ? err.message : tr('Erreur inconnue');
}

export interface RunDeps {
  sink: MigrationSink;
  resolve: Resolver;
  videos: VideoLister;
  inflate?: Inflate;
  onProgress?: (job: MigrationJob) => void;
  signal?: AbortSignal;
}

async function applyItem(job: MigrationJob, it: MigrationItem, deps: RunDeps): Promise<{ s: ItemStatus; r?: string }> {
  if (it.skipReason) return { s: 'skipped', r: it.skipReason };
  let t: ResolvedTitle;
  try {
    t = await deps.resolve(it);
  } catch (err) {
    if (err instanceof NotFound) return { s: 'failed', r: err.message };
    throw err;
  }
  const key = t.type + ':' + t.id;
  if (it.anime) tagAnime([key]);
  switch (it.action) {
    case 'library':
      await deps.sink.library(t, it.at ?? 0);
      return { s: 'ok' };
    case 'list': {
      const list = it.list ?? 'watchlist';
      if (!deps.sink.hasLists) {
        await deps.sink.library(t, it.at ?? 0);
        return { s: 'ok', r: tr('Ajouté à la bibliothèque (listes indisponibles sur ce profil)') };
      }
      const name = LIST_NAME[list] + ' · ' + SOURCE_LABEL[job.source].replace(/ \(fichier\)$/, '');
      const id = await deps.sink.ensureList(list, name, job.lists[list]);
      job.lists[list] = id;
      const already = await deps.sink.listItem(id, t);
      return already ? { s: 'skipped', r: tr('Déjà dans la liste « {name} »', { name }) } : { s: 'ok' };
    }
    case 'watched': {
      if (t.type === 'movie') {
        await deps.sink.watched(t, null);
        rememberWatchDate(key, it.at ?? 0);
        return { s: 'ok' };
      }
      let episodes = it.episodes ?? [];
      if (!episodes.length && it.stremioWatched) {
        const imdb = t.imdb ?? it.ref.imdb;
        if (!imdb) return { s: 'failed', r: tr('Épisodes vus illisibles : identifiant IMDb manquant') };
        try {
          episodes = await decodeWatched(it.stremioWatched, await deps.videos(imdb), deps.inflate);
        } catch (err) {
          if (err instanceof NotFound) return { s: 'failed', r: err.message };
          if (isTransient(err)) throw err;
          return { s: 'failed', r: tr('Épisodes vus illisibles dans les données Stremio') };
        }
      }
      if (!episodes.length) return { s: 'skipped', r: tr('Aucun épisode vu à reprendre') };
      await deps.sink.watched(t, episodes);
      rememberWatchDate(key, it.at ?? 0);
      return { s: 'ok' };
    }
    case 'progress': {
      const pos = it.positionSec ?? 0;
      const dur = it.durationSec ?? 0;
      if (pos <= 0 || dur <= 0) return { s: 'skipped', r: tr('Position de lecture absente') };
      await deps.sink.progress(t, it.season !== undefined ? { season: it.season, episode: it.episode } : {}, pos, dur);
      return { s: 'ok' };
    }
  }
}

export async function runJob(job: MigrationJob, deps: RunDeps): Promise<MigrationJob> {
  job.status = 'running';
  delete job.pausedReason;
  saveJob(job);
  let sinceSave = 0;
  for (const it of job.items) {
    if (job.results[it.uid]) continue;
    if (deps.signal?.aborted) {
      job.status = 'paused';
      job.pausedReason = tr('Import interrompu : il reprendra là où il s’est arrêté.');
      saveJob(job);
      return job;
    }
    try {
      job.results[it.uid] = await applyItem(job, it, deps);
    } catch (err) {
      if (isTransient(err)) {
        job.status = 'paused';
        job.pausedReason = tr('Connexion perdue : l’import reprendra là où il s’est arrêté, sans doublon.');
        saveJob(job);
        deps.onProgress?.(job);
        return job;
      }
      job.results[it.uid] = { s: 'failed', r: reasonOf(err) };
    }
    deps.onProgress?.(job);
    if (++sinceSave >= SAVE_EVERY) { saveJob(job); sinceSave = 0; }
  }
  job.status = 'done';
  job.finishedAt = Date.now();
  saveJob(job);
  return job;
}
