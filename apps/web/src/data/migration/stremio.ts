import { appFetch } from '../crossFetch';
import {
  hasRef, isObject, num, refOfMediaId, str, timeOf, typeOf,
  type MigrationAddon, type MigrationBundle, type MigrationItem, type MigrationSource,
} from './types';
import { t } from '../../i18n';

export const STREMIO_API = 'https://api.strem.io/api/';
const TIMEOUT_MS = 30_000;

export class StremioError extends Error {
  constructor(public kind: 'credentials' | 'network' | 'other', message: string) {
    super(message);
    this.name = 'StremioError';
  }
}

const isLibraryItem = (v: unknown): v is Record<string, unknown> => isObject(v) && typeof v._id === 'string' && typeof v.type === 'string' && (isObject(v.state) || 'removed' in v);

function episodeOf(videoId: string): { season: number; episode: number } | null {
  const p = videoId.split(':');
  if (p.length < 3) return null;
  const season = Number(p[p.length - 2]);
  const episode = Number(p[p.length - 1]);
  return Number.isInteger(season) && Number.isInteger(episode) && episode > 0 ? { season, episode } : null;
}

export function itemsOfLibraryItem(raw: Record<string, unknown>): MigrationItem[] {
  const id = str(raw._id);
  const title = str(raw.name) || id;
  const st = isObject(raw.state) ? raw.state : {};
  const at = timeOf(st.lastWatched) || timeOf(raw._mtime) || timeOf(raw._ctime);
  const type = typeOf(raw.type);
  const ref = refOfMediaId(id);
  const base = { type: type ?? 'movie', ref, title, at } as const;
  if (!type) {
    if (raw.removed === true) return [];
    return [{ ...base, uid: 'stremio:' + id + ':library', action: 'library', skipReason: str(raw.type) === 'tv' || str(raw.type) === 'channel' ? t('Chaîne TV : pas de correspondance dans la bibliothèque') : t('Type « {type} » non pris en charge', { type: str(raw.type) }) }];
  }
  if (!hasRef(ref)) {
    if (raw.removed === true) return [];
    return [{ ...base, uid: 'stremio:' + id + ':library', action: 'library', skipReason: t('Titre propre à un addon (identifiant « {v} »), sans équivalent TMDB', { v: id.split(':')[0] }) }];
  }
  const out: MigrationItem[] = [];
  const inLibrary = raw.removed !== true && raw.temp !== true;
  const timesWatched = num(st.timesWatched) ?? 0;
  const flagged = num(st.flaggedWatched) ?? 0;
  const watchedField = str(st.watched);
  const offsetMs = num(st.timeOffset) ?? 0;
  const durationMs = num(st.duration) ?? 0;
  if (inLibrary) {
    out.push({ ...base, uid: 'stremio:' + id + ':library', action: 'library', at: timeOf(raw._ctime) || at });
    const started = timesWatched > 0 || flagged > 0 || offsetMs > 0 || (watchedField !== '' && !watchedField.startsWith('undefined:'));
    if (!started) out.push({ ...base, uid: 'stremio:' + id + ':watchlist', action: 'list', list: 'watchlist', at: timeOf(raw._ctime) || at });
  }
  if (type === 'movie' && (flagged > 0 || timesWatched > 0)) out.push({ ...base, uid: 'stremio:' + id + ':watched', action: 'watched' });
  if (type === 'tv' && watchedField && !watchedField.startsWith('undefined:')) out.push({ ...base, uid: 'stremio:' + id + ':watched', action: 'watched', stremioWatched: watchedField });
  if (offsetMs > 0 && durationMs > 0) {
    const ep = type === 'tv' ? episodeOf(str(st.video_id)) : null;
    if (type === 'movie' || ep) {
      out.push({ ...base, uid: 'stremio:' + id + ':progress', action: 'progress', positionSec: Math.floor(offsetMs / 1000), durationSec: Math.floor(durationMs / 1000), ...ep });
    }
  }
  return out;
}

function likedItems(root: Record<string, unknown>): MigrationItem[] {
  const raw = ['likes', 'liked', 'loved'].map((k) => root[k]).find(Array.isArray) as unknown[] | undefined;
  if (!raw) return [];
  const out: MigrationItem[] = [];
  for (const v of raw) {
    const id = typeof v === 'string' ? v : isObject(v) ? str(v.id) || str(v.mediaId) || str(v._id) : '';
    const type = isObject(v) ? typeOf(v.type ?? v.mediaType) : null;
    const ref = refOfMediaId(id);
    if (!id || !hasRef(ref)) continue;
    out.push({ uid: 'stremio:' + id + ':favorites', action: 'list', list: 'favorites', type: type ?? 'movie', ref, title: isObject(v) ? str(v.name) || id : id, ...(type ? {} : { typeUnknown: true }) });
  }
  return out;
}

const OFFICIAL_HOSTS = /(^|\.)strem\.io$|(^|\.)stremio\.com$|^127\.0\.0\.1$|^localhost$/;

export function addonOfDescriptor(d: unknown): MigrationAddon | null {
  if (!isObject(d)) return null;
  const url = str(d.transportUrl) || str(d.transport_url) || str(d.manifestUrl);
  if (!url) return null;
  const manifest = isObject(d.manifest) ? d.manifest : {};
  const flags = isObject(d.flags) ? d.flags : {};
  let host = '';
  try { host = new URL(url).hostname; } catch {}
  return { manifestUrl: url, name: str(manifest.name) || str(d.name) || host || t('Addon'), official: flags.official === true || flags.protected === true || OFFICIAL_HOSTS.test(host) };
}

function arraysOf(root: unknown): unknown[][] {
  if (Array.isArray(root)) return [root];
  if (!isObject(root)) return [];
  const out: unknown[][] = [];
  for (const v of Object.values(root)) {
    if (Array.isArray(v)) out.push(v);
    else if (isObject(v)) {
      for (const w of Object.values(v)) if (Array.isArray(w)) out.push(w);
      if (Object.values(v).some(isLibraryItem)) out.push(Object.values(v));
    }
  }
  return out;
}

export function parseStremioExport(json: unknown, source: MigrationSource = 'stremio-file'): MigrationBundle {
  const items: MigrationItem[] = [];
  const addons: MigrationAddon[] = [];
  const seen = new Set<string>();
  for (const arr of arraysOf(json)) {
    for (const v of arr) {
      if (isLibraryItem(v)) {
        if (seen.has(v._id as string)) continue;
        seen.add(v._id as string);
        items.push(...itemsOfLibraryItem(v));
      } else {
        const a = isObject(v) && (v.transportUrl || v.transport_url) ? addonOfDescriptor(v) : null;
        if (a && !addons.some((x) => x.manifestUrl === a.manifestUrl)) addons.push(a);
      }
    }
  }
  if (isObject(json)) items.push(...likedItems(json));
  const notes: string[] = [];
  if (!seen.size && !addons.length) notes.push(t('Aucune bibliothèque ni addon Stremio reconnu dans ce fichier.'));
  return { source, items, addons, notes };
}

type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

async function apiCall<T>(method: string, body: Record<string, unknown>, fetchFn: FetchFn): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetchFn(STREMIO_API + method, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
  } catch {
    throw new StremioError('network', t('Stremio est injoignable depuis cet appareil. Vérifie ta connexion puis réessaie.'));
  } finally {
    clearTimeout(timer);
  }
  let data: unknown;
  try { data = await res.json(); } catch { data = null; }
  if (isObject(data) && isObject(data.error)) {
    const e = data.error;
    if (e.wrongPass === true || e.wrongEmail === true || e.code === 2 || e.code === 3) throw new StremioError('credentials', t('E-mail ou mot de passe Stremio incorrect.'));
    throw new StremioError('other', t('Stremio a refusé la demande : {v}.', { v: (str(e.message) || t('erreur inconnue')) }));
  }
  if (!res.ok || !isObject(data) || !('result' in data)) throw new StremioError('other', t('Réponse inattendue de Stremio (HTTP {status}).', { status: res.status }));
  return data.result as T;
}

export interface StremioAccountOptions {
  addons?: boolean;
  fetchFn?: FetchFn;
  onStep?: (step: 'login' | 'library' | 'addons') => void;
}

export async function readStremioAccount(email: string, password: string, opts: StremioAccountOptions = {}): Promise<MigrationBundle> {
  const fetchFn = opts.fetchFn ?? ((u, i) => appFetch(u, i));
  opts.onStep?.('login');
  const login = await apiCall<{ authKey?: string }>('login', { type: 'Login', email, password, facebook: false }, fetchFn);
  const authKey = isObject(login) ? str(login.authKey) : '';
  if (!authKey) throw new StremioError('other', t('Stremio n’a pas ouvert de session.'));
  try {
    opts.onStep?.('library');
    const lib = await apiCall<unknown[]>('datastoreGet', { authKey, collection: 'libraryItem', ids: [], all: true }, fetchFn);
    const bundle = parseStremioExport({ library: Array.isArray(lib) ? lib : [] }, 'stremio');
    bundle.notes = bundle.notes.filter((n) => n !== t('Aucune bibliothèque ni addon Stremio reconnu dans ce fichier.'));
    if (opts.addons) {
      opts.onStep?.('addons');
      const col = await apiCall<{ addons?: unknown[] }>('addonCollectionGet', { type: 'AddonCollectionGet', authKey, update: true }, fetchFn);
      const list = isObject(col) && Array.isArray(col.addons) ? col.addons : [];
      bundle.addons = list.map(addonOfDescriptor).filter((a): a is MigrationAddon => a !== null);
    }
    return bundle;
  } finally {
    void apiCall('logout', { type: 'Logout', authKey }, fetchFn).catch(() => undefined);
  }
}
