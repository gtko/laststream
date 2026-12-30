import type { App, Ctx } from '../http/app-env.js';
import { queryParams, sendEmpty, sendJson } from '../http/respond.js';
import type { AppDeps } from '../deps.js';
import { signLiveTicket } from '../party/ticket.js';
import { createRateLimiter } from '../rate-limit.js';
import { createSharedLimiter } from '../rate-limit-shared.js';
import { parseHandle } from './social-handles.js';
import type { SocialV2Repo, UserBackend, UserRepo } from './repo.js';
import { assertProfileAccess, assertUnlocked, type Session, sessionOf } from './session.js';
import { friendLibraryQuery } from './social-validation.js';
import { detachEvenings } from './social-evenings-live.js';
import { emitSocialEvent } from './social-v2-events.js';
import { SOCIAL_LIVE_PATH } from './social-v2-live.js';
import type { HomeProgressResponse, HomeRecommendationsResponse, HomeWatchingResponse } from '@laststream/protocol/social';
import type { FriendView, PresenceChange } from './social-v2-store.js';
import {
  historyQuerySchema,
  homeProgressQuery,
  homeRecommendationsQuery,
  homeWatchingQuery,
  isPid,
  presenceSchema,
  recommendationKeySchema,
  recommendationSchema,
  requestSchema,
  statusSchema,
} from './social-v2-validation.js';
import { parseWith, UserApiError } from './validation.js';

export interface Actor {
  accountId: string;
  pid: string;
  handle: { name: string; tag: string; full: string };
  avatarColor: string;
  lockedProfileId: string | null;
  avatar?: string;
}

export async function actorOf(c: Ctx, users: UserRepo, social: SocialV2Repo, secret: string, known?: Session): Promise<Actor> {
  const session = known ?? (await sessionOf(users, c));
  const profileId = c.req.header('x-profile-id');
  if (profileId === undefined || profileId === '') throw new UserApiError(400, 'profile_required');
  assertProfileAccess(session, profileId);
  const profile = await users.findProfile(session.account.id, profileId);
  if (profile === undefined) throw new UserApiError(404, 'profile_not_found');
  if (profile.isKid) throw new UserApiError(403, 'kid_profile');
  if (session.lockedProfileId === null) assertUnlocked(c, session, profile, secret);
  const identity = await social.identityOf(session.account.id, profile.id);
  if (identity === undefined || identity.pid === null || identity.handle === null) throw new UserApiError(404, 'profile_not_found');
  return {
    accountId: session.account.id,
    pid: identity.pid,
    handle: identity.handle,
    avatarColor: profile.avatarColor,
    ...(profile.avatar ? { avatar: profile.avatar } : {}),
    lockedProfileId: session.lockedProfileId,
  };
}

export function pidParam(raw: string, notFound: string): string {
  if (!isPid(raw)) throw new UserApiError(404, notFound);
  return raw;
}

const LIVE_TICKETS_PER_MINUTE = 20;
const FRIEND_REQUESTS_PER_HOUR = 20;

export function registerSocialV2Routes(router: App, deps: AppDeps, backend: UserBackend): void {
  const users = () => backend.users();
  const social = () => backend.socialV2();
  const actor = (c: Ctx) => actorOf(c, users(), social(), deps.secret);
  const liveTickets = createSharedLimiter(deps.sharedLimits, 'liveTicket', LIVE_TICKETS_PER_MINUTE, 60_000);
  const friendRequests = createRateLimiter(FRIEND_REQUESTS_PER_HOUR, 3_600_000);

  const announcePresence = (change: PresenceChange | undefined): void => {
    for (const delivery of change?.deliveries ?? []) {
      emitSocialEvent(deps.socialEvents, delivery.pids, { t: 'presence', friend: delivery.friend });
    }
  };

  const friendViewFor = async (viewer: string, subject: string): Promise<FriendView> => {
    const view = await social().friendViewOf(viewer, subject, Date.now());
    if (view === undefined) throw new UserApiError(404, 'friend_not_found');
    return view;
  };

  router.get('/social/me', async (c) => {
    const me = await actor(c);
    return sendJson(c, { pid: me.pid, handle: me.handle, status: await social().statusOf(me.pid), avatarColor: me.avatarColor, ...(me.avatar ? { avatar: me.avatar } : {}) });
  });

  router.put('/social/status', async (c) => {
    const me = await actor(c);
    const { status } = parseWith(statusSchema, c.get('body'));
    announcePresence(await social().setStatus(me.pid, status, Date.now()));
    return sendJson(c, { status });
  });

  router.get('/social/friends', async (c) => {
    const me = await actor(c);
    return sendJson(c, await social().listFriends(me.pid, Date.now()));
  });

  router.post('/social/requests', async (c) => {
    const me = await actor(c);
    const { handle } = parseWith(requestSchema, c.get('body'));
    const parsed = parseHandle(handle);
    if (parsed === null) throw new UserApiError(400, 'invalid_body', ['handle:format']);
    const verdict = friendRequests(me.pid);
    if (!verdict.allowed) throw new UserApiError(429, 'rate_limited', undefined, verdict.retryAfterSec);
    const outcome = await social().requestFriend(me.pid, parsed.key, parsed.tag, Date.now());
    if (outcome.result === 'not_found') throw new UserApiError(404, 'handle_not_found');
    if (outcome.result === 'self') throw new UserApiError(400, 'self');
    if (outcome.result === 'already_friends') throw new UserApiError(409, 'already_friends');
    if (outcome.result === 'already_requested') throw new UserApiError(409, 'already_requested');
    if (outcome.result === 'limit_reached') throw new UserApiError(429, 'friend_limit_reached');
    if (outcome.result === 'accepted') {
      const toOther = await friendViewFor(outcome.other.pid, me.pid);
      const toMe = await friendViewFor(me.pid, outcome.other.pid);
      emitSocialEvent(deps.socialEvents, [outcome.other.pid], { t: 'friend', friend: toOther });
      emitSocialEvent(deps.socialEvents, [me.pid], { t: 'friend', friend: toMe });
      return sendJson(c, { friend: toMe }, 200);
    }
    emitSocialEvent(deps.socialEvents, [outcome.outgoing.pid], { t: 'request', request: outcome.incoming });
    return sendJson(c, { request: outcome.outgoing }, 201);
  });

  router.post('/social/requests/:pid/accept', async (c) => {
    const me = await actor(c);
    const otherPid = pidParam(String(c.req.param('pid')), 'request_not_found');
    const outcome = await social().acceptRequest(me.pid, otherPid, Date.now());
    if (outcome.result === 'not_found') throw new UserApiError(404, 'request_not_found');
    if (outcome.result === 'limit_reached') throw new UserApiError(429, 'friend_limit_reached');
    const toOther = await friendViewFor(outcome.other.pid, me.pid);
    const toMe = await friendViewFor(me.pid, outcome.other.pid);
    emitSocialEvent(deps.socialEvents, [outcome.other.pid], { t: 'friend', friend: toOther });
    emitSocialEvent(deps.socialEvents, [me.pid], { t: 'friend', friend: toMe });
    return sendJson(c, { friend: toMe });
  });

  router.delete('/social/requests/:pid', async (c) => {
    const me = await actor(c);
    const otherPid = pidParam(String(c.req.param('pid')), 'request_not_found');
    if (!(await social().declineRequest(me.pid, otherPid))) throw new UserApiError(404, 'request_not_found');
    emitSocialEvent(deps.socialEvents, [otherPid], { t: 'unfriend', pid: me.pid });
    return sendEmpty(c, 204);
  });

  router.delete('/social/friends/:pid', async (c) => {
    const me = await actor(c);
    const otherPid = pidParam(String(c.req.param('pid')), 'friend_not_found');
    if (!(await social().removeFriend(me.pid, otherPid))) throw new UserApiError(404, 'friend_not_found');
    emitSocialEvent(deps.socialEvents, [otherPid], { t: 'unfriend', pid: me.pid });
    emitSocialEvent(deps.socialEvents, [me.pid], { t: 'unfriend', pid: otherPid });
    await detachEvenings(deps, backend, me.pid, otherPid);
    return sendEmpty(c, 204);
  });

  router.get('/social/friends/:pid/library', async (c) => {
    const me = await actor(c);
    const targetPid = pidParam(String(c.req.param('pid')), 'friend_not_found');
    const query = parseWith(friendLibraryQuery, queryParams(c));
    const page = await social().friendLibrary(me.pid, targetPid, query.type, query.limit, query.offset);
    if (page === undefined) throw new UserApiError(404, 'friend_not_found');
    return sendJson(c, { ...page, limit: query.limit, offset: query.offset });
  });

  router.get('/social/friends/:pid/history', async (c) => {
    const me = await actor(c);
    const targetPid = pidParam(String(c.req.param('pid')), 'friend_not_found');
    const query = parseWith(historyQuerySchema, queryParams(c));
    const outcome = await social().friendHistory(me.pid, targetPid, query.limit);
    if (outcome.result === 'unknown') throw new UserApiError(404, 'friend_not_found');
    if (outcome.result === 'hidden') throw new UserApiError(403, 'hidden');
    return sendJson(c, { items: outcome.items });
  });

  router.get('/social/home/watching', async (c) => {
    const me = await actor(c);
    const query = parseWith(homeWatchingQuery, queryParams(c));
    const items = await social().homeWatching(me.pid, query.limit, Date.now());
    return sendJson(c, { items } satisfies HomeWatchingResponse);
  });

  router.get('/social/home/progress', async (c) => {
    const me = await actor(c);
    const query = parseWith(homeProgressQuery, queryParams(c));
    const items = await social().friendsProgressFor(me.pid, query.titles, Date.now());
    return sendJson(c, { items } satisfies HomeProgressResponse);
  });

  router.put('/social/recommendations', async (c) => {
    const me = await actor(c);
    const input = parseWith(recommendationSchema, c.get('body'));
    const outcome = await social().setRecommendation(me.pid, input, Date.now());
    if (outcome === 'limit_reached') throw new UserApiError(429, 'recommendation_limit_reached');
    return sendEmpty(c, 204);
  });

  router.delete('/social/recommendations/:type/:tmdbId', async (c) => {
    const me = await actor(c);
    const key = parseWith(recommendationKeySchema, { type: String(c.req.param('type')), tmdbId: String(c.req.param('tmdbId')) });
    await social().deleteRecommendation(me.pid, key.type, key.tmdbId);
    return sendEmpty(c, 204);
  });

  router.get('/social/home/recommendations', async (c) => {
    const me = await actor(c);
    const query = parseWith(homeRecommendationsQuery, queryParams(c));
    const items = await social().homeRecommendations(me.pid, query.before, query.limit, Date.now());
    const body: HomeRecommendationsResponse = { items };
    const last = items[items.length - 1];
    if (items.length === query.limit && last !== undefined) body.next = last.createdAt;
    return sendJson(c, body);
  });

  router.put('/social/presence', async (c) => {
    const me = await actor(c);
    const { watching } = parseWith(presenceSchema, c.get('body'));
    announcePresence(await social().heartbeat(me.pid, watching ?? null, Date.now()));
    return sendEmpty(c, 204);
  });

  router.delete('/social/presence', async (c) => {
    const me = await actor(c);
    announcePresence(await social().clearPresence(me.pid, Date.now()));
    return sendEmpty(c, 204);
  });

  router.post('/social/live-ticket', async (c) => {
    const me = await actor(c);
    const verdict = await liveTickets(me.pid);
    if (!verdict.allowed) throw new UserApiError(429, 'rate_limited', undefined, verdict.retryAfterSec);
    const { ticket } = signLiveTicket(me.pid, me.accountId, Date.now(), deps.secret);
    return sendJson(c, { wsPath: `${SOCIAL_LIVE_PATH}?ticket=${ticket}` });
  });
}
