import type { AppDeps } from '../deps.js';
import type { UserBackend } from './repo.js';
import type { ProgressState } from './social-v2-activity.js';
import { recordProgressActivity } from './social-v2-activity-routes.js';
import { emitSocialEvent, type OwnProgressView, type SocialEvent } from './social-v2-events.js';
import type { MediaType } from './store.js';

type Profile = { id: string; accountId: string };

export async function announceToOwnDevices(backend: UserBackend, deps: AppDeps, profile: Profile, event: SocialEvent): Promise<void> {
  if (deps.socialEvents === undefined) return;
  const identity = await backend.socialV2().identityOf(profile.accountId, profile.id);
  if (identity?.pid) emitSocialEvent(deps.socialEvents, [identity.pid], event);
}

type SavedProgress = Omit<OwnProgressView, 'tmdbId'> & { tmdbId: number | null; type: MediaType };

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
