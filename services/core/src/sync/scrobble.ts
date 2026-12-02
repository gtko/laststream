/**
 * Scrobbling Trakt et Simkl déduit des progressions déjà envoyées par l'app (PUT /user/profiles/:id/progress, toutes les 10 s
 * pendant la lecture) : le lecteur n'a rien à savoir des services. Règles :
 * - un titre (ou épisode) qui devient « vu » (90 %) envoie `stop` : le service l'ajoute à l'historique ;
 * - une lecture en cours envoie `start` au premier passage, puis au plus une fois toutes les 10 minutes, ou quand on
 *   change d'épisode : le profil apparaît « en train de regarder » sur le service.
 * Tout est fait après la réponse (waitUntil) et ne fait jamais échouer l'écriture de la progression.
 */

import type { UserRepo } from '../user/repo.js';
import type { MediaType } from '../user/store.js';
import { accessToken, type SyncDeps } from './run.js';
import type { ScrobbleTarget, SyncProvider } from './provider.js';
import type { SyncService } from './types.js';

const RESTART_MS = 10 * 60_000;
/** Profils sans lien : réponse gardée une minute par isolat, pour ne pas relire la base toutes les 10 s. */
const NO_LINK_TTL_MS = 60_000;
const noLink = new Map<string, number>();

export function forgetNoLink(profileId: string): void {
  noLink.delete(profileId);
}

export interface ProgressEvent {
  type: MediaType;
  tmdbId: number | null;
  imdbId: string | null;
  season: number;
  episode: number;
  positionSec: number;
  durationSec: number;
  wasFinished: boolean;
  finished: boolean;
}

export type ScrobbleDecision = { action: 'start' | 'stop'; progress: number } | null;

/** Décision pure : quoi envoyer pour cette progression, compte tenu du dernier scrobble. */
export function scrobbleDecision(ev: ProgressEvent, last: { key: string; at: number } | undefined, key: string, now: number): ScrobbleDecision {
  if (!(ev.durationSec > 0)) return null;
  const pct = Math.min(100, Math.max(0, (ev.positionSec / ev.durationSec) * 100));
  if (ev.finished) return ev.wasFinished ? null : { action: 'stop', progress: Math.max(pct, 90) };
  if (pct < 1) return null;
  if (last && last.key === key && now - last.at < RESTART_MS) return null;
  return { action: 'start', progress: pct };
}

function scrobbleKey(ev: Pick<ProgressEvent, 'type' | 'tmdbId' | 'imdbId' | 'season' | 'episode'>): string {
  return `${ev.type}:${ev.tmdbId ?? ev.imdbId}:${ev.season}:${ev.episode}`;
}

function targetOf(ev: ProgressEvent): ScrobbleTarget | null {
  const ids = { ...(ev.tmdbId !== null ? { tmdb: ev.tmdbId } : {}), ...(ev.imdbId !== null ? { imdb: ev.imdbId } : {}) };
  if (!ids.tmdb && !ids.imdb) return null;
  if (ev.type === 'movie') return { kind: 'movie', ids };
  if (ev.season < 0 || ev.episode <= 0) return null;
  return { kind: 'episode', show: ids, season: ev.season, episode: ev.episode };
}

/** Envoie le scrobble d'une progression à chaque service lié qui l'a activé. Ne lève jamais. */
export async function scrobbleProgress(
  users: UserRepo,
  profileId: string,
  ev: ProgressEvent,
  client: (service: SyncService) => Promise<SyncProvider | null>,
  secret: string,
  now = Date.now(),
): Promise<void> {
  try {
    const skipUntil = noLink.get(profileId);
    if (skipUntil !== undefined && skipUntil > now) return;
    const links = (await users.syncLinks(profileId)).filter((l) => l.options.scrobble);
    if (!links.length) {
      noLink.set(profileId, now + NO_LINK_TTL_MS);
      return;
    }
    const target = targetOf(ev);
    if (target === null) return;
    const key = scrobbleKey(ev);
    await Promise.all(links.map(async (link) => {
      try {
        const decision = scrobbleDecision(ev, await users.scrobbleMark(profileId, link.service), key, now);
        if (decision === null) return;
        const provider = await client(link.service);
        if (provider === null) return;
        const deps: SyncDeps = { users, client: provider, secret, now: () => now };
        const token = await accessToken(link, deps);
        await users.setScrobbleMark(profileId, link.service, { key, at: now });
        await provider.scrobble(token, decision.action, target, Math.round(decision.progress * 100) / 100);
      } catch {
        // Service indisponible, jeton à renouveler : la synchro suivante rattrapera les vus.
      }
    }));
  } catch {
    // Base indisponible : rien à faire, la progression est déjà enregistrée.
  }
}
