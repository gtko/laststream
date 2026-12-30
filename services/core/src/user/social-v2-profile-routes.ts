import type { App, Ctx } from '../http/app-env.js';
import { sendJson } from '../http/respond.js';
import type { AppDeps } from '../deps.js';
import type { UserBackend } from './repo.js';
import { announceActivity } from './social-v2-activity.js';
import { actorOf, pidParam } from './social-v2-routes.js';
import { cleanProfilePatch, profilePatchSchema } from './social-v2-validation.js';
import { parseWith, UserApiError } from './validation.js';

function found<T>(view: T | undefined, code: string): T {
  if (view === undefined) throw new UserApiError(404, code);
  return view;
}

export function registerSocialV2ProfileRoutes(router: App, deps: AppDeps, backend: UserBackend): void {
  const users = () => backend.users();
  const social = () => backend.socialV2();
  const actor = (c: Ctx) => actorOf(c, users(), social(), deps.secret);

  router.get('/social/profile', async (c) => {
    const me = await actor(c);
    return sendJson(c, found(await social().profileOf(me.pid, Date.now()), 'profile_not_found'));
  });

  router.put('/social/profile', async (c) => {
    const me = await actor(c);
    const now = Date.now();
    const { patch, issues } = cleanProfilePatch(parseWith(profilePatchSchema, c.get('body')), now);
    if (issues.length > 0) throw new UserApiError(400, 'invalid_body', issues);
    const activity = await social().updateSocialProfile(me.pid, patch, now);
    for (const item of activity ?? []) await announceActivity(deps.socialEvents, social(), item);
    return sendJson(c, found(await social().profileOf(me.pid, now), 'profile_not_found'));
  });

  router.post('/social/profile/tag', async (c) => {
    const me = await actor(c);
    const now = Date.now();
    const outcome = await social().changeTag(me.pid, now);
    if (outcome.result === 'unknown') throw new UserApiError(404, 'profile_not_found');
    if (outcome.result === 'cooldown') throw new UserApiError(429, 'tag_cooldown', undefined, outcome.retryAfterSec);
    return sendJson(c, found(await social().profileOf(me.pid, now), 'profile_not_found'));
  });

  router.get('/social/friends/:pid/profile', async (c) => {
    const me = await actor(c);
    const targetPid = pidParam(String(c.req.param('pid')), 'friend_not_found');
    return sendJson(c, found(await social().friendProfileOf(me.pid, targetPid, Date.now()), 'friend_not_found'));
  });
}
