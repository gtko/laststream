/**
 * Synchro Trakt / Simkl par profil (LAST-1684) : types communs. Le serveur garde les jetons (chiffrés) et parle seul aux
 * services : le secret de l'application et les jetons ne quittent jamais le serveur.
 */

export type SyncService = 'trakt' | 'simkl';

/** Choix du profil pour un service lié. */
export interface SyncOptions {
  /** Films et épisodes vus, dans les deux sens. */
  history: boolean;
  /** « Ma liste » ↔ watchlist du service. */
  watchlist: boolean;
  /** Lecture en cours (« watching now ») et vus pendant la lecture. */
  scrobble: boolean;
  /** Reprise des lectures en pause sur le service (position). */
  playback: boolean;
}

export const DEFAULT_SYNC_OPTIONS: SyncOptions = { history: true, watchlist: true, scrobble: true, playback: true };

/** Jetons du service, chiffrés en base. `expiresAt` : ms depuis l'époque (0 = sans échéance, cas de Simkl). */
export interface SyncTokens {
  access: string;
  refresh?: string;
  expiresAt: number;
}

/** Curseurs et instantané de la dernière synchro réussie. */
export interface SyncState {
  /** Instantané « Ma liste » (côté Laststream) et watchlist (côté service) à la fin de la dernière synchro : fusion à trois voies. */
  localList?: string[];
  remoteList?: string[];
  /** Dernières activités du service (Trakt : /sync/last_activities), pour sauter une synchro sans changement. */
  remoteActivity?: string;
  /** Empreinte des données du profil à la dernière synchro (même usage). */
  localPrint?: string;
}

/** Ligne `profile_sync`. */
export interface SyncLinkRecord {
  profileId: string;
  service: SyncService;
  sealed: string;
  username: string | null;
  options: SyncOptions;
  state: SyncState;
  lastSyncAt: string | null;
  lastError: string | null;
  connectedAt: string;
  updatedAt: string;
}

/** Ce que le client voit d'un lien (jamais les jetons). */
export interface SyncLinkView {
  service: SyncService;
  connected: true;
  username: string | null;
  options: SyncOptions;
  lastSyncAt: string | null;
  lastError: string | null;
  connectedAt: string;
}

export function viewOf(link: SyncLinkRecord): SyncLinkView {
  return {
    service: link.service,
    connected: true,
    username: link.username,
    options: link.options,
    lastSyncAt: link.lastSyncAt,
    lastError: link.lastError,
    connectedAt: link.connectedAt,
  };
}

export function parseOptions(raw: unknown): SyncOptions {
  const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const flag = (k: keyof SyncOptions): boolean => (typeof o[k] === 'boolean' ? (o[k] as boolean) : DEFAULT_SYNC_OPTIONS[k]);
  return { history: flag('history'), watchlist: flag('watchlist'), scrobble: flag('scrobble'), playback: flag('playback') };
}

export function parseState(raw: unknown): SyncState {
  if (typeof raw !== 'object' || raw === null) return {};
  const o = raw as Record<string, unknown>;
  const list = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined);
  const out: SyncState = {};
  const localList = list(o.localList);
  const remoteList = list(o.remoteList);
  if (localList) out.localList = localList;
  if (remoteList) out.remoteList = remoteList;
  if (typeof o.remoteActivity === 'string') out.remoteActivity = o.remoteActivity;
  if (typeof o.localPrint === 'string') out.localPrint = o.localPrint;
  return out;
}
