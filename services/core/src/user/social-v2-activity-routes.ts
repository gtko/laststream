import type { App, Ctx } from '../http/app-env.js';
import { queryParams, sendJson } from '../http/respond.js';
import type { AppDeps } from '../deps.js';
import { type ActivityItem, type ActivityKind, type ActivityOptions, announceActivity, type ProgressState, progressActivityKinds } from './social-v2-activity.js';
import type { UserBackend } from './repo.js';
import { actorOf } from './social-v2-routes.js';
import { activityQuery, heatmapQuery, missedQuery } from './social-v2-validation.js';
import { type MediaRef, normalizeMedia } from './social-v2-store.js';
import { parseWith } from './validation.js';

function mediaOf(query: { type: 'movie' | 'series'; tmdbId: number; season?: number | undefined; episode?: number | undefined }): MediaRef {
  const media: MediaRef = { type: query.type, tmdbId: query.tmdbId };
  if (query.season !== undefined) media.season = query.season;
  if (query.episode !== undefined) media.episode = query.episode;
  return normalizeMedia(media);
}

export async function recordActivity(
  backend: UserBackend,
  deps: AppDeps,
  profile: { id: string; accountId: string },
  kind: ActivityKind,
  media: MediaRef,
  options: ActivityOptions,
  now: number,
): Promise<ActivityItem | undefined> {
  const social = backend.socialV2();
  const identity = await social.identityOf(profile.accountId, profile.id);
  if (identity === undefined || identity.isKid || identity.pid === null) return undefined;
  const item = await social.recordActivity(identity.pid, kind, media, options, now);
  if (item !== undefined) await announceActivity(deps.socialEvents, social, item);
  return item;
}

export async function recordProgressActivity(
  backend: UserBackend,
  deps: AppDeps,
  profile: { id: string; accountId: string },
  media: MediaRef,
  before: ProgressState | undefined,
  after: ProgressState,
  now: number,
): Promise<void> {
  for (const kind of progressActivityKinds(before, after)) {
    await recordActivity(backend, deps, profile, kind, media, {}, now);
  }
}

export async function recordActivityOf(
  backend: UserBackend,
  deps: AppDeps,
  pid: string,
  kind: ActivityKind,
  media: MediaRef,
  options: ActivityOptions,
  now: number,
): Promise<ActivityItem | undefined> {
  const social = backend.socialV2();
  const item = await social.recordActivity(pid, kind, media, options, now);
  if (item !== undefined) await announceActivity(deps.socialEvents, social, item);
  return item;
}

export function registerSocialV2ActivityRoutes(router: App, deps: AppDeps, backend: UserBackend): void {
  const social = () => backend.socialV2();
  const actor = (c: Ctx) => actorOf(c, backend.users(), backend.socialV2(), deps.secret);

  router.get('/social/activity', async (c) => {
    const me = await actor(c);
    const query = parseWith(activityQuery, queryParams(c));
    return sendJson(c, { items: await social().activityFeed(me.pid, query.before, query.limit) });
  });

  router.get('/social/notes/heatmap', async (c) => {
    const me = await actor(c);
    const query = parseWith(heatmapQuery, queryParams(c));
    return sendJson(c, { buckets: await social().notesHeatmap(me.pid, mediaOf(query), query.buckets) });
  });

  router.get('/social/missed', async (c) => {
    const me = await actor(c);
    const query = parseWith(missedQuery, queryParams(c));
    const media = query.type === undefined || query.tmdbId === undefined ? undefined : mediaOf({ ...query, type: query.type, tmdbId: query.tmdbId });
    return sendJson(c, await social().missedSince(me.pid, query.since, media));
  });
}
