import type { AppDeps } from '../deps.js';
import type { UserBackend } from './repo.js';
import type { ProgressState } from './social-v2-activity.js';
import { recordProgressActivity } from './social-v2-activity-routes.js';
import { emitSocialEvent, type OwnProgressView, type SocialEvent } from './social-v2-events.js';
import type { MediaType } from './store.js';

/**
 * Reprise synchronisée entre les appareils d'un même profil. Chaque appareil connecté garde la WebSocket sociale du profil
 * (`/user/social/live`, indexée par pid) : une progression écrite sur la TV arrive ainsi en direct sur le téléphone et le PC,
 * qui mettent « Reprendre la lecture » à jour sans attendre leur prochaine relecture. Un profil sans pid (enfant) n'a pas de
 * canal : ses appareils relisent le compte au retour au premier plan (côté client).
 */

type Profile = { id: string; accountId: string };

/** Envoie `event` aux appareils du profil lui-même. Sans gestionnaire temps réel ou sans pid : rien. */
export async function announceToOwnDevices(backend: UserBackend, deps: AppDeps, profile: Profile, event: SocialEvent): Promise<void> {
  if (deps.socialEvents === undefined) return;
  const identity = await backend.socialV2().identityOf(profile.accountId, profile.id);
  if (identity?.pid) emitSocialEvent(deps.socialEvents, [identity.pid], event);
}

/** Progression enregistrée, telle que la renvoie PUT /profiles/:id/progress. */
type SavedProgress = Omit<OwnProgressView, 'tmdbId'> & { tmdbId: number | null; type: MediaType };

/**
 * Suites d'une écriture de progression (hors reprise importée) : activité sociale (débuts et fins) puis annonce aux autres
 * appareils du profil. Un titre sans identifiant TMDB ne produit ni l'une ni l'autre.
 */
export async function afterOwnProgress(
  backend: UserBackend,
  deps: AppDeps,
  profile: Profile,
  change: { before: ProgressState | undefined; saved: ProgressState; item: SavedProgress },
): Promise<void> {
  const { item } = change;
  if (item.tmdbId === null) return;
  const media = { type: item.type, tmdbId: item.tmdbId, season: item.season ?? 0, episode: item.episode ?? 0 };
  await recordProgressActivity(backend, deps, profile, media, change.before, change.saved, Date.now());
  await announceToOwnDevices(backend, deps, profile, { t: 'progress', item: { ...item, tmdbId: item.tmdbId } });
}
