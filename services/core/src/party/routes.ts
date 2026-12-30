import { z } from 'zod';
import type { AppDeps } from '../deps.js';
import { type App, type Ctx, newApp } from '../http/app-env.js';
import { queryParams, sendEmpty, sendJson } from '../http/respond.js';
import { createSharedLimiter } from '../rate-limit-shared.js';
import type { UserBackend } from '../user/repo.js';
import { guestAvatarOf } from '../user/avatar.js';
import { userErrorHandler } from '../user/routes.js';
import { assertProfileAccess, assertUnlocked, sessionOf } from '../user/session.js';
import { emitSocialEvent } from '../user/social-v2-events.js';
import { convError } from '../user/social-v2-messages-routes.js';
import { actorOf, pidParam } from '../user/social-v2-routes.js';
import type { ConvScope } from '../user/social-v2-store.js';
import type { PartyRoomRecord } from '../user/social-store.js';
import type { ProfileRecord } from '../user/store.js';
import { mediaTypeSchema, parseWith, UserApiError } from '../user/validation.js';
import type { PartyBackend } from './backend.js';
import {
  DEFAULT_MAX_PARTICIPANTS,
  GUEST_SESSION_MS,
  MAX_PARTICIPANTS_LIMIT,
  MIN_PARTICIPANTS,
  parseFingerprint,
  type RoomInfo,
} from './protocol.js';
import { createPartyRoom, participantOf as participantKeyOf } from './create-room.js';
import { cleanGuestName, newGuestId, signGuestToken, signRoomInviteToken, verifyRoomInviteToken } from './guest.js';
import { signTicket } from './ticket.js';
import { ROOM_ID } from './ws.js';

const PARTY_MOUNT = '/party';

const READ_LIMIT = 120;
const WRITE_LIMIT = 30;
const WINDOW_MS = 60_000;
const MAX_LIST = 50;

const POSTER = z
  .string()
  .max(300)
  .regex(/^(https?:\/\/\S+|\/[A-Za-z0-9._-]{1,100})$/);
const LANGUAGE = z.string().regex(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/);
const TMDB = z.number().int().positive().max(1_000_000_000);
const IMDB = z.string().regex(/^tt\d{1,10}$/);
const SEASON_EPISODE = z.number().int().min(0).max(10_000);

const createSchema = z.object({
  profileId: z.string().min(1).max(64),
  visibility: z.enum(['private', 'public']).default('private'),
  title: z.string().trim().min(1).max(200),
  poster: POSTER.nullable().optional(),
  language: LANGUAGE.optional(),
  media: z
    .object({ type: mediaTypeSchema, tmdbId: TMDB.optional(), imdbId: IMDB.optional(), season: SEASON_EPISODE.optional(), episode: SEASON_EPISODE.optional() })
    .refine((media) => media.tmdbId !== undefined || media.imdbId !== undefined, 'tmdbId_ou_imdbId_requis'),
  fingerprint: z.unknown().optional(),
  maxParticipants: z.number().int().min(MIN_PARTICIPANTS).max(MAX_PARTICIPANTS_LIMIT).default(DEFAULT_MAX_PARTICIPANTS),
});

const inviteLinkSchema = z.object({ profileId: z.string().min(1).max(64), rotate: z.boolean().default(false) });
const guestEntrySchema = z.object({ token: z.string().min(1).max(1024), name: z.string().min(1).max(200), avatar: z.string().max(101).optional() });
const joinSchema = z.object({ profileId: z.string().min(1).max(64) });
const friendInviteSchema = z.object({ pid: z.string().min(1).max(64) });
const inviteTitle = (title: string): string => [...title.replace(/\p{Cc}/gu, ' ').trim()].slice(0, 200).join('') || 'Salon';
const listSchema = z.object({
  profileId: z.string().min(1).max(64).optional(),
  language: LANGUAGE.optional(),
  limit: z
    .string()
    .regex(/^\d{1,3}$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(MAX_LIST))
    .optional()
    .transform((value) => value ?? 20),
  cursor: z.string().max(80).optional(),
});
const infoQuerySchema = z.object({ profileId: z.string().min(1).max(64).optional() });

function publicRow(record: PartyRoomRecord, info: RoomInfo) {
  return {
    id: record.id,
    title: record.title,
    poster: record.poster,
    language: record.language,
    mediaType: record.mediaType,
    host: record.hostUsername,
    participants: info.participants,
    maxParticipants: info.maxParticipants,
    createdAt: record.createdAt,
  };
}

export function registerPartyRoutes(app: App, deps: AppDeps, backend: UserBackend, party: PartyBackend | undefined): void {
  const users = () => backend.users();
  const social = () => backend.social();
  const socialV2 = () => backend.socialV2();
  const reads = createSharedLimiter(deps.sharedLimits, 'partyRead', READ_LIMIT, WINDOW_MS);
  const writes = createSharedLimiter(deps.sharedLimits, 'partyWrite', WRITE_LIMIT, WINDOW_MS);

  const router = newApp();
  router.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (c.req.method !== 'OPTIONS') {
      const verdict = await (c.req.method === 'GET' ? reads : writes)(c.get('ip') ?? 'inconnu');
      if (!verdict.allowed) throw new UserApiError(429, 'rate_limited', undefined, verdict.retryAfterSec);
    }
    await next();
  });
  if (party === undefined) {
    router.all('*', () => {
      throw new UserApiError(501, 'party_unavailable');
    });
    router.onError(userErrorHandler);
    app.route(PARTY_MOUNT, router);
    return;
  }

  async function profileFor(c: Ctx, profileId: string): Promise<{ account: Awaited<ReturnType<typeof sessionOf>>['account']; profile: ProfileRecord }> {
    const session = await sessionOf(users(), c);
    assertProfileAccess(session, profileId);
    const profile = await users().findProfile(session.account.id, profileId);
    if (profile === undefined) throw new UserApiError(404, 'profile_not_found');
    if (session.lockedProfileId === null) assertUnlocked(c, session, profile, deps.secret);
    return { account: session.account, profile };
  }

  const participantOf = (account: { id: string; username: string }, profile: ProfileRecord, mode: 'profile' | 'account') => participantKeyOf(backend, account, profile, mode);

  const roomId = (c: Ctx): string => {
    const id = c.req.param('id') ?? '';
    if (!ROOM_ID.test(id)) throw new UserApiError(404, 'room_not_found');
    return id;
  };

  async function inviteFriend(c: Ctx, id: string, raw: unknown): Promise<Response> {
    const input = parseWith(friendInviteSchema, raw);
    const me = await actorOf(c, users(), socialV2(), deps.secret);
    const target = pidParam(input.pid, 'profile_not_found');
    if (party === undefined) throw new UserApiError(501, 'party_unavailable');
    const stub = party.room(id);
    const info = await stub.info();
    if (info === null) throw new UserApiError(404, 'room_not_found');
    if (!(await stub.connected(me.accountId))) throw new UserApiError(403, 'not_member');
    const title = inviteTitle(info.title);
    const scope: ConvScope = { kind: 'dm', peer: target };
    const outcome = await socialV2().sendConvMessage(me.pid, scope, { kind: 'party', body: '', party: { partyId: id, title } }, Date.now());
    if (outcome.result === 'limit_reached') throw new UserApiError(429, 'rate_limited', undefined, outcome.retryAfterSec);
    if (outcome.result !== 'sent') throw convError(scope, outcome.result);
    for (const notice of outcome.notices) emitSocialEvent(deps.socialEvents, [notice.pid], { t: 'message', message: notice.payload });
    emitSocialEvent(deps.socialEvents, [target], {
      t: 'party_invite',
      from: { pid: me.pid, handle: me.handle, avatarColor: me.avatarColor, ...(me.avatar ? { avatar: me.avatar } : {}) },
      partyId: id,
      title,
    });
    return sendJson(c, { message: outcome.message }, 201);
  }

  router.get('/', async (c) => {
    const query = parseWith(listSchema, queryParams(c));
    const session = await sessionOf(users(), c);
    if (query.profileId !== undefined) {
      assertProfileAccess(session, query.profileId);
      const profile = await users().findProfile(session.account.id, query.profileId);
      if (profile === undefined) throw new UserApiError(404, 'profile_not_found');
      if (profile.isKid) throw new UserApiError(403, 'kid_profile');
    }
    const page = await social().listPublicRooms({ limit: query.limit, cursor: query.cursor, language: query.language });
    const infos = await Promise.all(page.rooms.map((record) => party.room(record.id).info()));
    const rooms = page.rooms.flatMap((record, index) => {
      const info = infos[index] ?? null;
      return info === null ? [] : [publicRow(record, info)];
    });
    return sendJson(c, { rooms, nextCursor: page.nextCursor });
  });

  router.post('/', async (c) => {
    await sessionOf(users(), c);
    const body = parseWith(createSchema, c.get('body'));
    const { account, profile } = await profileFor(c, body.profileId);
    if (body.visibility === 'public' && profile.isKid) throw new UserApiError(403, 'kid_profile');
    const { info } = await createPartyRoom(backend, party, { account, profile }, {
      visibility: body.visibility,
      title: body.title,
      poster: body.poster ?? null,
      language: body.language ?? null,
      media: body.media,
      fingerprint: parseFingerprint(body.fingerprint),
      maxParticipants: body.maxParticipants,
    });
    return sendJson(c, { room: info }, 201);
  });

  router.get('/:id', async (c) => {
    const id = roomId(c);
    const session = await sessionOf(users(), c);
    const query = parseWith(infoQuerySchema, queryParams(c));
    if (query.profileId !== undefined) assertProfileAccess(session, query.profileId);
    const info = await party.room(id).info();
    if (info === null) throw new UserApiError(404, 'room_not_found');
    if (info.visibility === 'public' && query.profileId !== undefined) {
      const profile = await users().findProfile(session.account.id, query.profileId);
      if (profile?.isKid === true) throw new UserApiError(403, 'kid_profile');
    }
    return sendJson(c, { room: info });
  });

  router.post('/:id/join', async (c) => {
    const id = roomId(c);
    await sessionOf(users(), c);
    const body = parseWith(joinSchema, c.get('body'));
    const { account, profile } = await profileFor(c, body.profileId);
    const stub = party.room(id);
    const info = await stub.info();
    if (info === null) throw new UserApiError(404, 'room_not_found');
    if (info.visibility === 'public' && profile.isKid) throw new UserApiError(403, 'kid_profile');
    const mode = (await stub.keyMode()) ?? 'account';
    const me = await participantOf(account, profile, mode);
    const check = await stub.check(me.key, mode === 'profile' ? me.name : undefined);
    if (check === 'closed') throw new UserApiError(404, 'room_not_found');
    if (check === 'banned') throw new UserApiError(403, 'banned');
    if (check === 'room_full') throw new UserApiError(409, 'room_full');
    if (check === 'name_taken') throw new UserApiError(409, 'name_taken');
    const { ticket, expiresAt } = signTicket(id, { accountId: me.key, username: me.name, avatarColor: profile.avatarColor, ...(profile.avatar ? { avatar: profile.avatar } : {}) }, Date.now(), deps.secret);
    return sendJson(c, { ticket, expiresAt, wsPath: `${PARTY_MOUNT}/${id}/ws?ticket=${ticket}`, room: info });
  });

  router.post('/:id/invite', async (c) => {
    const id = roomId(c);
    await sessionOf(users(), c);
    const raw: unknown = c.get('body');
    if (typeof raw === 'object' && raw !== null && 'pid' in raw) return inviteFriend(c, id, raw);
    const body = parseWith(joinSchema, raw);
    const { account, profile } = await profileFor(c, body.profileId);
    const stub = party.room(id);
    const info = await stub.info();
    if (info === null) throw new UserApiError(404, 'room_not_found');
    if (info.visibility === 'public' && profile.isKid) throw new UserApiError(403, 'kid_profile');
    const verdict = await stub.invite(account.id);
    if (verdict === 'not_found') throw new UserApiError(404, 'room_not_found');
    if (verdict === 'forbidden') throw new UserApiError(403, 'host_only');
    if (verdict === 'guests_full') throw new UserApiError(409, 'guests_full');
    if (verdict === 'rate_limited') throw new UserApiError(429, 'too_many_invites');
    const { token, expiresAt } = await signGuestToken(id, Date.now(), deps.secret);
    return sendJson(c, { token, expiresAt }, 201);
  });

  router.post('/:id/invite-link', async (c) => {
    const id = roomId(c);
    await sessionOf(users(), c);
    const body = parseWith(inviteLinkSchema, c.get('body'));
    const { account, profile } = await profileFor(c, body.profileId);
    const stub = party.room(id);
    const info = await stub.info();
    if (info === null) throw new UserApiError(404, 'room_not_found');
    if (info.visibility === 'public' && profile.isKid) throw new UserApiError(403, 'kid_profile');
    const verdict = await stub.inviteLink(account.id, body.rotate);
    if (!verdict.ok) {
      if (verdict.reason === 'not_found') throw new UserApiError(404, 'room_not_found');
      if (verdict.reason === 'forbidden') throw new UserApiError(403, 'host_only');
      throw new UserApiError(429, 'too_many_invites');
    }
    const token = await signRoomInviteToken(id, verdict.epoch, verdict.exp, deps.secret);
    return sendJson(c, { token, expiresAt: new Date(verdict.exp).toISOString() }, 201);
  });

  router.post('/:id/guest', async (c) => {
    const id = roomId(c);
    const body = parseWith(guestEntrySchema, c.get('body'));
    const now = Date.now();
    const link = await verifyRoomInviteToken(body.token, id, now, deps.secret);
    if (link === undefined) throw new UserApiError(403, 'invite_invalid');
    const wanted = cleanGuestName(body.name);
    if (wanted === undefined) throw new UserApiError(400, 'invalid_name');
    const avatar = body.avatar === undefined || body.avatar === '' ? undefined : guestAvatarOf(body.avatar);
    if (body.avatar !== undefined && body.avatar !== '' && avatar === undefined) throw new UserApiError(400, 'invalid_avatar');
    const guestId = newGuestId();
    const verdict = await party.room(id).enterGuest(guestId, wanted, link.epoch);
    if (!verdict.ok) {
      if (verdict.reason === 'not_found') throw new UserApiError(404, 'room_not_found');
      if (verdict.reason === 'link_revoked') throw new UserApiError(403, 'invite_revoked');
      if (verdict.reason === 'rate_limited') throw new UserApiError(429, 'too_many_entries');
      if (verdict.reason === 'name_banned') throw new UserApiError(403, 'banned');
      if (verdict.reason === 'name_taken') throw new UserApiError(409, 'name_taken');
      throw new UserApiError(409, verdict.reason);
    }
    const session = await signGuestToken(id, now, deps.secret, { gid: guestId, exp: Math.min(now + GUEST_SESSION_MS, verdict.exp), ...(avatar !== undefined ? { avatar } : {}) });
    return sendJson(c, { sessionToken: session.token, expiresAt: session.expiresAt, name: verdict.name, ...(avatar !== undefined ? { avatar } : {}) }, 201);
  });

  router.delete('/:id', async (c) => {
    const id = roomId(c);
    const { account } = await sessionOf(users(), c);
    const result = await party.room(id).close(account.isOwner ? null : account.id);
    if (result === 'forbidden') throw new UserApiError(403, 'host_only');
    await social().deletePartyRoom(id);
    if (result === 'not_found') throw new UserApiError(404, 'room_not_found');
    return sendEmpty(c, 204);
  });

  router.get('/:id/reports', async (c) => {
    const id = roomId(c);
    const { account } = await sessionOf(users(), c);
    const result = await party.room(id).reports(account.isOwner ? null : account.id);
    if (result === 'forbidden') throw new UserApiError(403, 'host_only');
    if (result === 'not_found') throw new UserApiError(404, 'room_not_found');
    return sendJson(c, { reports: result });
  });

  router.all('*', () => {
    throw new UserApiError(404, 'not_found');
  });
  router.onError(userErrorHandler);
  app.route(PARTY_MOUNT, router);
}
