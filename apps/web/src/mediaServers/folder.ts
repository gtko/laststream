/* Dossiers de l'ordinateur ou du NAS (app ordinateur seulement) : l'utilisateur choisit un dossier (disque local, partage réseau
 * monté ou chemin \\NAS\partage), l'app en liste les vidéos et leurs .nfo, puis chaque fichier est associé à sa fiche TMDB :
 * identifiant du .nfo d'abord, sinon nom du fichier (titre, année, épisode) et recherche TMDB. Les fichiers sont servis à mpv
 * par un petit serveur local de l'app (127.0.0.1, jeton aléatoire), jamais envoyés ailleurs. */
import { isShellEnvironment } from '../player/shell';
import { shellCall, type FolderReply } from './shellCall';
import { tmdb } from '../data/lt';
import { epKey, MediaServerError, pos, type IndexedTitle, type MediaFile, type MediaServer, type UnmatchedFile } from './types';
import { guessFromPath, parseNfo, titleSimilarity, VIDEO_EXT, type NameGuess, type NfoIds } from './parseName';
import { t } from '../i18n';

export const folderSupported = (): boolean => isShellEnvironment();

async function call(method: string, params: Record<string, unknown> = {}, timeoutMs = 120_000): Promise<FolderReply> {
  const r = await shellCall(method, params, timeoutMs);
  if (!r) throw new MediaServerError('network', t('L’app ordinateur ne répond pas : mets-la à jour puis réessaie.'));
  return r;
}

const failure = (r: FolderReply): MediaServerError => new MediaServerError(r.code === 'not_found' ? 'invalid' : 'other',
  r.code === 'not_found' ? t('Dossier introuvable : branche le disque ou reconnecte le partage réseau.') : r.code === 'cancelled' ? t('Aucun dossier choisi.') : t('Lecture du dossier impossible.'));

/** Sélecteur de dossier natif ; null si l'utilisateur annule. */
export async function pickFolder(): Promise<{ id: string; path: string; name: string } | null> {
  const r = await call('media-folder-pick', {}, 15 * 60_000);
  if (r.code === 'cancelled') return null;
  if (!r.ok || typeof r.id !== 'string' || typeof r.path !== 'string') throw failure(r);
  return { id: r.id, path: r.path, name: typeof r.name === 'string' && r.name ? r.name : r.path };
}

export async function forgetFolder(id: string): Promise<void> {
  await call('media-folder-remove', { id }, 10_000).catch(() => undefined);
}

export interface ScannedFile { p: string; s?: number; nfo?: string }

/** Vidéos du dossier (chemins relatifs, séparateur `/`) et contenu de leurs .nfo. */
export async function scanFolder(id: string): Promise<{ files: ScannedFile[]; base: string; nfos: Record<string, string> }> {
  const r = await call('media-folder-scan', { id }, 10 * 60_000);
  if (!r.ok || !Array.isArray(r.files)) throw failure(r);
  const nfos = r.nfos && typeof r.nfos === 'object' ? (r.nfos as Record<string, string>) : {};
  return { files: (r.files as ScannedFile[]).filter((f) => f && typeof f.p === 'string' && VIDEO_EXT.test(f.p)), base: typeof r.base === 'string' ? r.base : '', nfos };
}

let baseMemo: Promise<string> | null = null;
/** Adresse du serveur local de l'app pour les dossiers (change à chaque lancement de l'app). */
export function folderBase(): Promise<string> {
  if (!baseMemo) {
    baseMemo = call('media-folder-base', {}, 10_000).then((r) => (r.ok && typeof r.base === 'string' ? r.base : '')).catch(() => '');
    baseMemo.then((b) => { if (!b) baseMemo = null; });
  }
  return baseMemo;
}

export function folderStreamUrl(base: string, server: MediaServer, file: MediaFile): string {
  return base.replace(/\/+$/, '') + '/' + encodeURIComponent(server.userId ?? '') + '/' + file.ref.split('/').map(encodeURIComponent).join('/');
}

// ---------- Association aux fiches ----------

type TmdbFn = (path: string, params?: Record<string, string>) => Promise<any>;

interface Match { type: 'movie' | 'tv'; tmdb: number; imdb?: string; title: string; year?: number }

/** Fiche TMDB d'un titre deviné : premier résultat assez ressemblant (année à ±1 quand elle est connue). */
export async function searchTmdb(guess: Pick<NameGuess, 'type' | 'title' | 'year'>, fn: TmdbFn = tmdb): Promise<Match | null> {
  if (!guess.title) return null;
  const path = guess.type === 'movie' ? 'search/movie' : 'search/tv';
  const params: Record<string, string> = { query: guess.title, include_adult: 'false' };
  if (guess.year) params[guess.type === 'movie' ? 'year' : 'first_air_date_year'] = String(guess.year);
  let res = await fn(path, params);
  let list: any[] = Array.isArray(res?.results) ? res.results : [];
  if (!list.length && guess.year) { // année fausse dans le nom (date de sortie DVD) : sans l'année
    res = await fn(path, { query: guess.title, include_adult: 'false' });
    list = Array.isArray(res?.results) ? res.results : [];
  }
  const yearOf = (r: any): number | undefined => pos(String(r?.release_date ?? r?.first_air_date ?? '').slice(0, 4));
  const scored = list.slice(0, 8).map((r) => {
    const names = [r?.title, r?.name, r?.original_title, r?.original_name].filter((x): x is string => typeof x === 'string');
    const sim = Math.max(0, ...names.map((x) => titleSimilarity(guess.title, x)));
    const y = yearOf(r);
    const yearOk = !guess.year || !y || Math.abs(y - guess.year) <= 1;
    return { r, score: sim + (yearOk ? 0.25 : -0.5) + (guess.year && y === guess.year ? 0.15 : 0) };
  }).sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (!best || best.score < 0.75 || !pos(best.r?.id)) return null;
  const y = yearOf(best.r);
  return { type: guess.type, tmdb: best.r.id, title: String(best.r.title ?? best.r.name ?? guess.title), ...(y ? { year: y } : {}) };
}

/** Identifiants .nfo → fiche TMDB (le .nfo peut ne donner qu'IMDb ou TVDB). */
async function fromNfo(ids: NfoIds, type: 'movie' | 'tv', title: string, fn: TmdbFn): Promise<Match | null> {
  if (ids.tmdb) return { type, tmdb: ids.tmdb, ...(ids.imdb ? { imdb: ids.imdb } : {}), title };
  for (const [id, source] of [[ids.imdb, 'imdb_id'], [ids.tvdb ? String(ids.tvdb) : undefined, 'tvdb_id']] as const) {
    if (!id) continue;
    const found = await fn('find/' + id, { external_source: source });
    const hit = (type === 'movie' ? found?.movie_results : found?.tv_results)?.[0];
    if (pos(hit?.id)) return { type, tmdb: hit.id, ...(ids.imdb ? { imdb: ids.imdb } : {}), title: String(hit.title ?? hit.name ?? title) };
  }
  return null;
}

const dirOf = (p: string): string => p.split('/').slice(0, -1).join('/');
const stem = (p: string): string => p.replace(/\.[^./]+$/, '');

/** Associations faites à la main (`chemin relatif` → `movie:123` / `tv:456`), gardées avec le serveur. */
export type Overrides = Record<string, string>;

export interface FolderIndex { titles: IndexedTitle[]; unmatched: UnmatchedFile[] }

/**
 * Index d'un dossier : regroupe les fichiers par fiche. Les recherches TMDB sont mémorisées par (type, titre, année) : une
 * série de 200 épisodes ne coûte qu'une recherche. `nfos` : contenu des .nfo par chemin relatif.
 */
export async function indexFolder(files: readonly ScannedFile[], nfos: Record<string, string>, overrides: Overrides = {}, fn: TmdbFn = tmdb, onProgress?: (done: number, total: number) => void): Promise<FolderIndex> {
  const memo = new Map<string, Promise<Match | null>>();
  const once = (key: string, work: () => Promise<Match | null>): Promise<Match | null> => {
    let p = memo.get(key);
    if (!p) { p = work().catch(() => null); memo.set(key, p); }
    return p;
  };
  const byKey = new Map<string, IndexedTitle>();
  const unmatched: UnmatchedFile[] = [];
  let done = 0;
  const one = async (f: ScannedFile): Promise<void> => {
    const guess = guessFromPath(f.p);
    const nfo = nfos[stem(f.p) + '.nfo'] ?? (guess.type === 'movie' ? nfos[dirOf(f.p) ? dirOf(f.p) + '/movie.nfo' : 'movie.nfo'] : undefined);
    const ids = nfo ? parseNfo(nfo) : {};
    if (ids.season !== undefined && ids.episode !== undefined) Object.assign(guess, { type: 'tv', season: ids.season, episode: ids.episode });
    // Série : fiche de la série (tvshow.nfo) dans le dossier du fichier ou au-dessus.
    let showIds: NfoIds = {};
    if (guess.type === 'tv') {
      const parts = f.p.split('/').slice(0, -1);
      for (let i = parts.length; i >= 0; i -= 1) {
        const text = nfos[(parts.slice(0, i).join('/') ? parts.slice(0, i).join('/') + '/' : '') + 'tvshow.nfo'];
        if (text) { showIds = parseNfo(text); break; }
      }
    }
    const forced = overrides[f.p];
    let match: Match | null = null;
    if (forced && /^(movie|tv):\d+$/.test(forced)) {
      const [type, id] = forced.split(':');
      match = { type: type as 'movie' | 'tv', tmdb: Number(id), title: guess.title };
    } else if (guess.type === 'tv' && (showIds.tmdb || showIds.imdb || showIds.tvdb)) {
      match = await once('nfo:tv:' + (showIds.tmdb ?? showIds.imdb ?? showIds.tvdb), () => fromNfo(showIds, 'tv', guess.title, fn));
    } else if (guess.type === 'movie' && (ids.tmdb || ids.imdb)) {
      match = await once('nfo:movie:' + (ids.tmdb ?? ids.imdb), () => fromNfo(ids, 'movie', guess.title, fn));
    }
    if (!match) match = await once(guess.type + ':' + guess.title.toLowerCase() + ':' + (guess.year ?? ''), () => searchTmdb(guess, fn));
    onProgress?.(++done, files.length);
    const file: MediaFile = { ref: f.p, name: f.p.split('/').pop() ?? f.p, ...(f.s ? { size: f.s } : {}) };
    const isEpisode = match?.type === 'tv' && guess.season !== undefined && guess.episode !== undefined;
    if (!match || (match.type === 'tv' && !isEpisode)) {
      unmatched.push({ ref: f.p, name: file.name, guess: [guess.title, guess.year, guess.type === 'tv' && guess.season !== undefined ? 'S' + guess.season + 'E' + guess.episode : ''].filter(Boolean).join(' · ') });
      return;
    }
    const key = match.type + ':' + match.tmdb;
    let title = byKey.get(key);
    if (!title) {
      title = { type: match.type, tmdb: match.tmdb, ...(match.imdb ? { imdb: match.imdb } : {}), title: match.title, ...(match.year ? { year: match.year } : {}), key: match.type === 'tv' ? dirOf(f.p) : f.p };
      byKey.set(key, title);
    }
    if (match.type === 'movie') (title.files ??= []).push(file);
    else {
      const eps = (title.episodes ??= {});
      const last = guess.episodeEnd ?? guess.episode!;
      for (let e = guess.episode!; e <= last; e += 1) (eps[epKey(guess.season!, e)] ??= []).push(file);
    }
  };
  // 4 fichiers à la fois : les recherches TMDB passent par lastAddon, qui a ses propres limites.
  let next = 0;
  const sorted = [...files].sort((a, b) => a.p.localeCompare(b.p));
  await Promise.all(Array.from({ length: 4 }, async () => { while (next < sorted.length) await one(sorted[next++]); }));
  return { titles: [...byKey.values()], unmatched };
}

/** Lien ou numéro TMDB collé par l'utilisateur → `movie:123` / `tv:456` ; vide si illisible. `type` : type deviné pour un simple numéro. */
export function tmdbRefOf(raw: unknown, type: 'movie' | 'tv' = 'movie'): string {
  const v = String(raw ?? '').trim();
  const m = /themoviedb\.org\/(movie|tv)\/(\d+)/i.exec(v);
  if (m) return m[1].toLowerCase() + ':' + m[2];
  const k = /^(movie|tv|film|serie|série)\s*[:/ ]\s*(\d+)$/i.exec(v);
  if (k) return (/^(tv|serie|série)$/i.test(k[1]) ? 'tv' : 'movie') + ':' + k[2];
  return /^\d+$/.test(v) ? type + ':' + v : '';
}
