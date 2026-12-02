/**
 * Exécution d'une synchro Trakt ou Simkl pour un profil : jetons (rafraîchis au besoin), lecture des deux côtés, fusion
 * (merge.ts), écritures locales en une transaction, envois au service, nouvel instantané. Une synchro sans changement
 * d'un côté ni de l'autre (dernières activités du service et empreinte du profil identiques) s'arrête après deux lectures.
 */

import { decryptJson, encryptJson } from '../config/codec.js';
import { getServerServices, type ServerServicesEnv } from '../config/server-services.js';
import type { UserRepo } from '../user/repo.js';
import { emptyPlan, localPrint, mergePlan, type MergeCounts } from './merge.js';
import { type FetchFn, ServiceError, type SyncProvider } from './provider.js';
import { SimklClient } from './simkl.js';
import { TraktClient } from './trakt.js';
import type { SyncLinkRecord, SyncService, SyncTokens } from './types.js';

/** Rafraîchir le jeton quand il expire dans moins d'une heure. */
const REFRESH_MARGIN_MS = 3600_000;
/** Bail d'une synchro : au-delà, une autre synchro peut repartir (synchro interrompue). */
const RUN_LEASE_MS = 5 * 60_000;
const sealPurpose = (service: SyncService, profileId: string): string => `sync-${service}:${profileId}`;

export function sealTokens(tokens: SyncTokens, service: SyncService, profileId: string, secret: string): string {
  return encryptJson(tokens, secret, sealPurpose(service, profileId));
}

export function openTokens(sealed: string, service: SyncService, profileId: string, secret: string): SyncTokens | null {
  try {
    const v = decryptJson(sealed, secret, sealPurpose(service, profileId));
    if (typeof v !== 'object' || v === null) return null;
    const t = v as Record<string, unknown>;
    if (typeof t.access !== 'string') return null;
    return { access: t.access, ...(typeof t.refresh === 'string' ? { refresh: t.refresh } : {}), expiresAt: typeof t.expiresAt === 'number' ? t.expiresAt : 0 };
  } catch {
    return null;
  }
}

/** Client du service avec les identifiants de l'application, ou null si le propriétaire ne les a pas encore posés. */
export async function syncProvider(service: SyncService, env: ServerServicesEnv, fetchFn: FetchFn): Promise<SyncProvider | null> {
  const keys = await getServerServices(env);
  if (service === 'trakt') {
    if (!keys.traktClientId || !keys.traktClientSecret) return null;
    return new TraktClient({ clientId: keys.traktClientId, clientSecret: keys.traktClientSecret }, fetchFn);
  }
  // Simkl : le secret n'existe que pour une application de type « Server apps ».
  if (!keys.simklClientId) return null;
  return new SimklClient({ clientId: keys.simklClientId, clientSecret: keys.simklClientSecret ?? '' }, fetchFn);
}

export async function servicesConfigured(env: ServerServicesEnv): Promise<Record<SyncService, boolean>> {
  const keys = await getServerServices(env);
  return { trakt: !!(keys.traktClientId && keys.traktClientSecret), simkl: !!keys.simklClientId };
}

export class SyncRunError extends Error {
  constructor(readonly code: 'not_configured' | 'reconnect' | 'busy' | 'unavailable' | 'not_linked') {
    super(code);
    this.name = 'SyncRunError';
  }
}

export interface SyncDeps {
  users: UserRepo;
  client: SyncProvider;
  secret: string;
  /** Attente entre deux écritures (remplacée dans les tests). */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Jeton d'accès valide (rafraîchi et réenregistré si besoin). */
export async function accessToken(link: SyncLinkRecord, deps: SyncDeps): Promise<string> {
  const tokens = openTokens(link.sealed, link.service, link.profileId, deps.secret);
  if (tokens === null) throw new SyncRunError('reconnect');
  const now = deps.now?.() ?? Date.now();
  if (tokens.expiresAt === 0 || tokens.expiresAt - now > REFRESH_MARGIN_MS) return tokens.access;
  if (!tokens.refresh) throw new SyncRunError('reconnect');
  let fresh: SyncTokens;
  try {
    fresh = await deps.client.refresh(tokens.refresh);
  } catch (err) {
    if (err instanceof ServiceError && (err.status === 400 || err.status === 401)) throw new SyncRunError('reconnect');
    throw new SyncRunError('unavailable');
  }
  await deps.users.patchSyncLink(link.profileId, link.service, { sealed: sealTokens(fresh, link.service, link.profileId, deps.secret) }, new Date(now).toISOString());
  return fresh.access;
}

export interface SyncResult {
  /** Rien n'a changé d'un côté ni de l'autre depuis la dernière synchro. */
  unchanged: boolean;
  counts: MergeCounts;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Synchronise un profil avec son service. Lève SyncRunError (code lisible par le client). */
export async function runSync(link: SyncLinkRecord, deps: SyncDeps, force = false): Promise<SyncResult> {
  const nowMs = deps.now?.() ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const { users } = deps;
  if (!(await users.claimSyncRun(link.profileId, link.service, nowIso, new Date(nowMs + RUN_LEASE_MS).toISOString()))) {
    throw new SyncRunError('busy');
  }
  try {
    const token = await accessToken(link, deps);
    const activity = await deps.client.activity(token);
    const local = await users.syncLocalData(link.profileId);
    const print = localPrint(local);
    if (!force && link.state.remoteActivity === activity && link.state.localPrint === print) {
      await users.patchSyncLink(link.profileId, link.service, { lastSyncAt: nowIso, lastError: null }, nowIso);
      return { unchanged: true, counts: emptyPlan().counts };
    }
    const remote = await deps.client.read(token, link.options);
    const plan = mergePlan(local, remote, link.state, link.options, nowIso);
    const l = plan.local;
    if (l.watched.length || l.libraryAdd.length || l.libraryRemove.length || l.progress.length) await users.applySyncWrites(link.profileId, l);
    await deps.client.push(token, plan.remote, remote, deps.sleep ?? defaultSleep);
    const pushed = plan.remote.history.movies.length + plan.remote.history.shows.length + plan.remote.listAdd.length + plan.remote.listRemove.length > 0;
    // Nos propres envois changent les dernières activités : on les relit pour que la prochaine synchro puisse s'arrêter tôt.
    const after = pushed ? await deps.client.activity(token) : activity;
    const afterLocal = l.watched.length || l.libraryAdd.length || l.libraryRemove.length || l.progress.length ? localPrint(await users.syncLocalData(link.profileId)) : print;
    await users.patchSyncLink(
      link.profileId,
      link.service,
      { state: { localList: plan.localList, remoteList: plan.remoteList, remoteActivity: after, localPrint: afterLocal }, lastSyncAt: nowIso, lastError: null },
      nowIso,
    );
    return { unchanged: false, counts: plan.counts };
  } catch (err) {
    const code = err instanceof SyncRunError ? err.code : err instanceof ServiceError && err.status === 401 ? 'reconnect' : 'unavailable';
    await users.patchSyncLink(link.profileId, link.service, { lastError: code }, nowIso).catch(() => false);
    if (err instanceof SyncRunError) throw err;
    throw new SyncRunError(code);
  } finally {
    await users.releaseSyncRun(link.profileId, link.service).catch(() => undefined);
  }
}
