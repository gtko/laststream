import type { z } from 'zod';
import { cleanShareNote, LIST_ID, listCreateSchema, listItemKeySchema, listItemSchema, listUpdateSchema, SHARE_CODE, shareLinkSchema, shareSchema } from './social-v3-validation.js';
import type { App, Ctx } from '../http/app-env.js';
import { queryParams, sendEmpty, sendJson } from '../http/respond.js';
import type { AppDeps } from '../deps.js';
import { createSharedLimiter } from '../rate-limit-shared.js';
import type { UserBackend } from './repo.js';
import { recordActivityOf } from './social-v2-activity-routes.js';
import { detachEvenings } from './social-evenings-live.js';
import { emitSocialEvent } from './social-v2-events.js';
import { convError } from './social-v2-messages-routes.js';
import { actorOf, pidParam } from './social-v2-routes.js';
import { convKey, type ConvScope } from './social-v2-store.js';
import { isPid, isSingleEmoji, messagesQuery } from './social-v2-validation.js';
import { cleanConvBody, convMessageSchema, groupCreateSchema, groupUpdateSchema, isGroupId, parseConv, reactionSchema, voteSchema } from './social-v3-validation.js';
import { joinAnswerSchema, prefsPatchSchema, relationSchema, reportSchema } from './social-v3-validation.js';
import { parseWith, UserApiError } from './validation.js';

function registerPrefsRoutes(router: App, deps: AppDeps, backend: UserBackend): void {
  const social = () => backend.socialV2();
  const actor = (c: Ctx) => actorOf(c, backend.users(), backend.socialV2(), deps.secret);

  router.get('/social/prefs', async (c) => {
    const me = await actor(c);
    return sendJson(c, await social().prefsOf(me.pid));
  });

  router.put('/social/prefs', async (c) => {
    const me = await actor(c);
    const patch = parseWith(prefsPatchSchema, c.get('body'));
    return sendJson(c, await social().updatePrefs(me.pid, patch));
  });

  router.put('/social/friends/:pid/relation', async (c) => {
    const me = await actor(c);
    const friendPid = pidParam(String(c.req.param('pid')), 'friend_not_found');
    const input = parseWith(relationSchema, c.get('body'));
    const nickname = input.nickname === undefined ? undefined : input.nickname === '' ? null : input.nickname;
    const view = await social().updateRelation(me.pid, friendPid, { ...input, nickname }, Date.now());
    if (view === undefined) throw new UserApiError(404, 'friend_not_found');
    return sendJson(c, view);
  });

  router.get('/social/blocks', async (c) => {
    const me = await actor(c);
    return sendJson(c, { blocked: await social().blockedOf(me.pid) });
  });

  router.post('/social/blocks/:pid', async (c) => {
    const me = await actor(c);
    const targetPid = pidParam(String(c.req.param('pid')), 'profile_not_found');
    const outcome = await social().blockProfile(me.pid, targetPid, Date.now());
    if (outcome.result === 'self') throw new UserApiError(400, 'self');
    if (outcome.result === 'not_found') throw new UserApiError(404, 'profile_not_found');
    if (outcome.result === 'household') throw new UserApiError(400, 'household');
    if (outcome.unlinked) {
      emitSocialEvent(deps.socialEvents, [targetPid], { t: 'unfriend', pid: me.pid });
      emitSocialEvent(deps.socialEvents, [me.pid], { t: 'unfriend', pid: targetPid });
    }
    await detachEvenings(deps, backend, me.pid, targetPid);
    return sendEmpty(c, 204);
  });

  router.delete('/social/blocks/:pid', async (c) => {
    const me = await actor(c);
    const targetPid = pidParam(String(c.req.param('pid')), 'block_not_found');
    if (!(await social().unblockProfile(me.pid, targetPid))) throw new UserApiError(404, 'block_not_found');
    return sendEmpty(c, 204);
  });

  router.post('/social/reports', async (c) => {
    const me = await actor(c);
    const input = parseWith(reportSchema, c.get('body'));
    if (!isPid(input.pid)) throw new UserApiError(404, 'profile_not_found');
    const outcome = await social().addReport(me.pid, input.pid, input.reason, input.details, Date.now());
    if (outcome.result === 'self') throw new UserApiError(400, 'self');
    if (outcome.result === 'not_found') throw new UserApiError(404, 'profile_not_found');
    if (outcome.result === 'rate_limited') throw new UserApiError(429, 'rate_limited', undefined, outcome.retryAfterSec);
    return c.body(null, 201);
  });

  router.post('/social/friends/:pid/join-request', async (c) => {
    const me = await actor(c);
    const hostPid = pidParam(String(c.req.param('pid')), 'friend_not_found');
    const outcome = await social().requestJoin(me.pid, hostPid, Date.now());
    if (outcome.result === 'self') throw new UserApiError(400, 'self');
    if (outcome.result === 'not_found') throw new UserApiError(404, 'friend_not_found');
    if (outcome.result === 'not_allowed') throw new UserApiError(403, 'not_allowed');
    if (outcome.result === 'rate_limited') throw new UserApiError(429, 'rate_limited', undefined, outcome.retryAfterSec);
    if (outcome.fresh) emitSocialEvent(deps.socialEvents, [hostPid], { t: 'join_request', from: outcome.from });
    return sendEmpty(c, 204);
  });

  router.post('/social/join-requests/:pid', async (c) => {
    const me = await actor(c);
    const requesterPid = pidParam(String(c.req.param('pid')), 'request_not_found');
    const input = parseWith(joinAnswerSchema, c.get('body'));
    if (!(await social().answerJoin(me.pid, requesterPid))) throw new UserApiError(404, 'request_not_found');
    emitSocialEvent(deps.socialEvents, [requesterPid], {
      t: 'join_answer',
      pid: me.pid,
      accept: input.accept,
      ...(input.partyId === undefined ? {} : { partyId: input.partyId }),
    });
    return sendEmpty(c, 204);
  });
}

const TYPING_INTERVAL_MS = 333;

function registerConvRoutes(router: App, deps: AppDeps, backend: UserBackend): void {
  const social = () => backend.socialV2();
  const actor = (c: Ctx) => actorOf(c, backend.users(), backend.socialV2(), deps.secret);
  const typingLimit = createSharedLimiter(deps.sharedLimits, 'typing', 1, TYPING_INTERVAL_MS);

  const scopeOf = (c: Ctx): ConvScope => {
    const scope = parseConv(String(c.req.param('conv')));
    if (scope === undefined) throw new UserApiError(404, 'conv_not_found');
    return scope;
  };

  const groupOf = (c: Ctx): string => {
    const id = String(c.req.param('id'));
    if (!isGroupId(id)) throw new UserApiError(404, 'group_not_found');
    return id;
  };

  router.get('/social/conv/:conv/messages', async (c) => {
    const me = await actor(c);
    const scope = scopeOf(c);
    const query = parseWith(messagesQuery, queryParams(c));
    const outcome = await social().convMessages(me.pid, scope, query.before, query.limit);
    if (outcome.result !== 'ok') throw convError(scope, outcome.result);
    return sendJson(c, { messages: outcome.messages });
  });

  router.post('/social/conv/:conv/messages', async (c) => {
    const me = await actor(c);
    const scope = scopeOf(c);
    const input = parseWith(convMessageSchema, c.get('body'));
    if (input.kind === 'party') throw new UserApiError(400, 'kind_not_allowed');
    const { body, issues } = cleanConvBody(input.kind, input.body ?? '');
    if (issues.length > 0) throw new UserApiError(400, 'invalid_body', issues);
    const outcome = await social().sendConvMessage(
      me.pid,
      scope,
      { kind: input.kind, body, title: input.title, moment: input.moment, party: input.party, poll: input.poll, replyTo: input.replyTo },
      Date.now(),
    );
    if (outcome.result === 'limit_reached') throw new UserApiError(429, 'rate_limited', undefined, outcome.retryAfterSec);
    if (outcome.result === 'reply_unknown') throw new UserApiError(400, 'invalid_body', ['replyTo:unknown']);
    if (outcome.result !== 'sent') throw convError(scope, outcome.result);
    for (const notice of outcome.notices) emitSocialEvent(deps.socialEvents, [notice.pid], { t: 'message', message: notice.payload });
    return sendJson(c, { message: outcome.message }, 201);
  });

  router.put('/social/conv/:conv/read', async (c) => {
    const me = await actor(c);
    const scope = scopeOf(c);
    const outcome = await social().markConvRead(me.pid, scope, Date.now());
    if (outcome.result !== 'ok') throw convError(scope, outcome.result);
    if (outcome.count > 0 && outcome.peer !== undefined) emitSocialEvent(deps.socialEvents, [outcome.peer], { t: 'read', pid: me.pid, at: outcome.at });
    return sendEmpty(c, 204);
  });

  router.post('/social/conv/:conv/messages/:id/reactions', async (c) => {
    const me = await actor(c);
    const scope = scopeOf(c);
    const messageId = String(c.req.param('id'));
    const input = parseWith(reactionSchema, c.get('body'));
    if (!isSingleEmoji(input.emoji)) throw new UserApiError(400, 'invalid_body', ['emoji:not_emoji']);
    const outcome = await social().toggleReaction(me.pid, scope, messageId, input.emoji, Date.now());
    if (outcome.result === 'message_not_found') throw new UserApiError(404, 'message_not_found');
    if (outcome.result === 'rate_limited') throw new UserApiError(429, 'rate_limited', undefined, outcome.retryAfterSec);
    if (outcome.result === 'too_many_emojis') throw new UserApiError(409, 'too_many_reactions');
    if (outcome.result !== 'ok') throw convError(scope, outcome.result);
    for (const notice of outcome.notices) {
      emitSocialEvent(deps.socialEvents, [notice.pid], { t: 'reaction', conv: notice.conv, id: messageId, reactions: notice.payload });
    }
    return sendJson(c, { reactions: outcome.reactions });
  });

  router.post('/social/conv/:conv/polls/:pollId/vote', async (c) => {
    const me = await actor(c);
    const scope = scopeOf(c);
    const pollId = String(c.req.param('pollId'));
    const input = parseWith(voteSchema, c.get('body'));
    const outcome = await social().votePoll(me.pid, scope, pollId, input.optionId, Date.now());
    if (outcome.result === 'poll_not_found') throw new UserApiError(404, 'poll_not_found');
    if (outcome.result === 'option_unknown') throw new UserApiError(400, 'invalid_body', ['optionId:unknown']);
    if (outcome.result === 'poll_closed') throw new UserApiError(409, 'poll_closed');
    if (outcome.result === 'already_voted') throw new UserApiError(409, 'already_voted');
    if (outcome.result !== 'ok') throw convError(scope, outcome.result);
    for (const notice of outcome.notices) emitSocialEvent(deps.socialEvents, [notice.pid], { t: 'poll', conv: notice.conv, poll: notice.payload });
    return sendJson(c, { poll: outcome.poll });
  });

  router.post('/social/conv/:conv/typing', async (c) => {
    const me = await actor(c);
    const scope = scopeOf(c);
    const verdict = await typingLimit(`${me.pid}|${convKey(scope)}`);
    if (!verdict.allowed) throw new UserApiError(429, 'rate_limited', undefined, verdict.retryAfterSec);
    const outcome = await social().typingNotices(me.pid, scope);
    if (outcome.result !== 'ok') throw convError(scope, outcome.result);
    for (const notice of outcome.notices) emitSocialEvent(deps.socialEvents, [notice.pid], { t: 'typing', conv: notice.conv, pid: me.pid });
    return sendEmpty(c, 204);
  });

  router.post('/social/groups', async (c) => {
    const me = await actor(c);
    const input = parseWith(groupCreateSchema, c.get('body'));
    const outcome = await social().createGroup(me.pid, input.name, input.members, Date.now());
    if (outcome.result === 'self') throw new UserApiError(400, 'self');
    if (outcome.result === 'not_friend') throw new UserApiError(403, 'not_friend');
    if (outcome.result === 'not_allowed') throw new UserApiError(403, 'not_allowed', outcome.refused);
    if (outcome.result === 'rate_limited') throw new UserApiError(429, 'rate_limited', undefined, outcome.retryAfterSec);
    if (outcome.result !== 'ok') throw new UserApiError(400, 'invalid_body');
    return sendJson(c, outcome.conversation, 201);
  });

  router.put('/social/groups/:id', async (c) => {
    const me = await actor(c);
    const groupId = groupOf(c);
    const input = parseWith(groupUpdateSchema, c.get('body'));
    const outcome = await social().updateGroup(me.pid, groupId, input, Date.now());
    if (outcome.result === 'unknown') throw new UserApiError(404, 'group_not_found');
    if (outcome.result === 'owner_only') throw new UserApiError(403, 'owner_only');
    if (outcome.result === 'self') throw new UserApiError(400, 'self');
    if (outcome.result === 'not_friend') throw new UserApiError(403, 'not_friend');
    if (outcome.result === 'not_allowed') throw new UserApiError(403, 'not_allowed', outcome.refused);
    if (outcome.result === 'full') throw new UserApiError(409, 'group_full');
    if (outcome.result !== 'ok') throw new UserApiError(400, 'invalid_body');
    return sendJson(c, outcome.conversation);
  });

  router.delete('/social/groups/:id/me', async (c) => {
    const me = await actor(c);
    const groupId = groupOf(c);
    if (!(await social().leaveGroup(me.pid, groupId))) throw new UserApiError(404, 'group_not_found');
    return sendEmpty(c, 204);
  });
}

type ShareInput = z.infer<typeof shareSchema>;

function shareMessage(input: ShareInput): { kind: 'title' | 'moment'; body: string; title?: NonNullable<ShareInput['title']>; moment?: NonNullable<ShareInput['moment']> } {
  if (input.kind === 'title') {
    if (input.title === undefined) throw invalid(['title:required']);
    if (input.moment !== undefined) throw invalid(['moment:kind_mismatch']);
    return { kind: 'title', body: '', title: input.title };
  }
  if (input.moment === undefined) throw invalid(['moment:required']);
  if (input.title !== undefined) throw invalid(['title:kind_mismatch']);
  return { kind: 'moment', body: '', moment: input.moment };
}

function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as T;
}

function invalid(issues: string[]): UserApiError {
  return new UserApiError(400, 'invalid_body', issues);
}

function listFailure(result: string): UserApiError {
  switch (result) {
    case 'owner_only':
      return new UserApiError(403, 'owner_only');
    case 'unknown':
      return new UserApiError(404, 'profile_not_found');
    case 'not_friend':
      return new UserApiError(403, 'not_friend');
    case 'too_many_members':
      return new UserApiError(409, 'too_many_members');
    case 'list_limit_reached':
      return new UserApiError(429, 'list_limit_reached');
    case 'list_full':
      return new UserApiError(409, 'list_full');
    case 'item_exists':
      return new UserApiError(409, 'item_exists');
    case 'item_not_found':
      return new UserApiError(404, 'item_not_found');
    default:
      return new UserApiError(404, 'list_not_found');
  }
}

function registerShareRoutes(router: App, deps: AppDeps, backend: UserBackend): void {
  const users = () => backend.users();
  const socialV2 = () => backend.socialV2();
  const store = () => backend.socialV3();
  const actor = (c: Ctx) => actorOf(c, users(), socialV2(), deps.secret);

  const announceList = (audience: readonly string[], listId: string): void => {
    emitSocialEvent(deps.socialEvents, audience, { t: 'list', listId });
  };

  const listIdOf = (c: Ctx): string => {
    const id = String(c.req.param('id'));
    if (!LIST_ID.test(id)) throw new UserApiError(404, 'list_not_found');
    return id;
  };

  router.post('/social/share', async (c) => {
    const me = await actor(c);
    const input = parseWith(shareSchema, c.get('body'));
    const message = shareMessage(input);
    const text = cleanConvBody(input.kind, input.body ?? '');
    if (text.issues.length > 0) throw invalid(text.issues);
    const body = text.body !== '' ? text.body : (message.title ?? message.moment)?.title ?? '';
    const scopes: ConvScope[] = [];
    const seen = new Set<string>();
    for (const target of input.to) {
      const scope: ConvScope = 'pid' in target ? { kind: 'dm', peer: target.pid } : { kind: 'group', id: target.group };
      if (!seen.has(convKey(scope))) {
        seen.add(convKey(scope));
        scopes.push(scope);
      }
    }
    if (scopes.length === 0) throw new UserApiError(400, 'no_recipient');
    const outcome = await socialV2().shareConv(me.pid, scopes, { ...message, body }, Date.now());
    if (outcome.result === 'limit_reached') throw new UserApiError(429, 'rate_limited', undefined, outcome.retryAfterSec);
    if (outcome.result !== 'sent') {
      throw convError(outcome.scope, outcome.result);
    }
    for (const entry of outcome.sent) {
      for (const notice of entry.notices) emitSocialEvent(deps.socialEvents, [notice.pid], { t: 'message', message: notice.payload });
    }
    return sendJson(c, { messages: outcome.sent.map((entry) => entry.message) }, 201);
  });

  router.post('/social/share-links', async (c) => {
    const me = await actor(c);
    const input = parseWith(shareLinkSchema, c.get('body'));
    if (input.withInvite && me.lockedProfileId !== null) throw new UserApiError(403, 'profile_locked');
    const note = cleanShareNote(input.note);
    if (note.issues.length > 0) throw invalid(note.issues);
    const title = input.title ?? (await store().titleOfMedia(input.type, input.tmdbId));
    if (title === undefined) throw new UserApiError(400, 'title_required');
    const outcome = await store().createShareLink(
      me.accountId,
      me.pid,
      defined({
        type: input.type,
        tmdbId: input.tmdbId,
        title,
        poster: input.poster,
        pos: input.pos,
        end: input.end,
        note: note.note,
        withInvite: input.withInvite,
      }),
      Date.now(),
    );
    if (outcome.result === 'invite_quota_reached') throw new UserApiError(429, 'invite_quota_reached');
    if (outcome.result === 'rate_limited') throw new UserApiError(429, 'rate_limited', undefined, outcome.retryAfterSec);
    const url = `${new URL(c.req.url).origin}/t/${outcome.code}`;
    return sendJson(c, defined({ url, code: outcome.code, inviteCode: outcome.inviteCode }), 201);
  });

  router.get('/social/share-links/:code', async (c) => {
    const ip = c.get('ip');
    if (ip === undefined || ip === '') throw new UserApiError(400, 'ip_required');
    const now = Date.now();
    const retryAfterSec = await store().consumePublicRead(ip, now);
    if (retryAfterSec !== undefined) throw new UserApiError(429, 'rate_limited', undefined, retryAfterSec);
    const code = String(c.req.param('code'));
    if (!SHARE_CODE.test(code)) throw new UserApiError(404, 'share_not_found');
    const view = await store().shareLinkByCode(code, now);
    if (view === undefined) throw new UserApiError(404, 'share_not_found');
    if (view === 'expired') throw new UserApiError(410, 'expired');
    return sendJson(c, view);
  });

  router.get('/social/share-links', async (c) => {
    const me = await actor(c);
    const origin = new URL(c.req.url).origin;
    const links = await store().ownShareLinks(me.pid, Date.now());
    return sendJson(c, { links: links.map((link) => ({ ...link, url: `${origin}/t/${link.code}` })) });
  });

  router.delete('/social/share-links/:code', async (c) => {
    const me = await actor(c);
    const code = String(c.req.param('code'));
    if (!SHARE_CODE.test(code) || !(await store().deleteShareLink(me.pid, code))) throw new UserApiError(404, 'share_not_found');
    return sendEmpty(c, 204);
  });

  router.get('/social/lists', async (c) => {
    const me = await actor(c);
    return sendJson(c, { lists: await store().listsOf(me.pid, Date.now()) });
  });

  router.post('/social/lists', async (c) => {
    const me = await actor(c);
    const input = parseWith(listCreateSchema, c.get('body'));
    const outcome = await store().createList(me.pid, input.name, input.members ?? [], Date.now());
    if (outcome.result === 'rate_limited') throw new UserApiError(429, 'rate_limited', undefined, outcome.retryAfterSec);
    if (outcome.result !== 'ok') throw listFailure(outcome.result);
    announceList(outcome.audience, outcome.list.id);
    return sendJson(c, outcome.list, 201);
  });

  router.get('/social/lists/:id', async (c) => {
    const me = await actor(c);
    const list = await store().listDetail(me.pid, listIdOf(c), Date.now());
    if (list === undefined) throw new UserApiError(404, 'list_not_found');
    return sendJson(c, list);
  });

  router.put('/social/lists/:id', async (c) => {
    const me = await actor(c);
    const id = listIdOf(c);
    const input = parseWith(listUpdateSchema, c.get('body'));
    const patch = defined({ name: input.name, add: input.add, remove: input.remove });
    const outcome = await store().updateList(me.pid, id, patch, Date.now());
    if (outcome.result !== 'ok') throw listFailure(outcome.result);
    announceList(outcome.audience, id);
    return sendJson(c, outcome.list);
  });

  router.delete('/social/lists/:id', async (c) => {
    const me = await actor(c);
    const id = listIdOf(c);
    const outcome = await store().deleteList(me.pid, id);
    if (outcome.result !== 'ok') throw listFailure(outcome.result);
    announceList(outcome.audience, id);
    return sendEmpty(c, 204);
  });

  router.post('/social/lists/:id/items', async (c) => {
    const me = await actor(c);
    const id = listIdOf(c);
    const input = parseWith(listItemSchema, c.get('body'));
    const outcome = await store().addItem(me.pid, id, defined({ type: input.type, tmdbId: input.tmdbId, title: input.title, poster: input.poster }), Date.now());
    if (outcome.result !== 'ok') throw listFailure(outcome.result);
    announceList(outcome.audience, id);
    await recordActivityOf(
      backend,
      deps,
      me.pid,
      'listed',
      { type: input.type, tmdbId: input.tmdbId },
      defined({ title: input.title, poster: input.poster }),
      Date.now(),
    );
    return sendJson(c, { item: outcome.item }, 201);
  });

  router.delete('/social/lists/:id/items/:type/:tmdbId', async (c) => {
    const me = await actor(c);
    const id = listIdOf(c);
    const key = listItemKeySchema.safeParse({ type: c.req.param('type'), tmdbId: c.req.param('tmdbId') });
    if (!key.success) throw new UserApiError(404, 'item_not_found');
    const outcome = await store().removeItem(me.pid, id, key.data.type, key.data.tmdbId);
    if (outcome.result !== 'ok') throw listFailure(outcome.result);
    announceList(outcome.audience, id);
    return sendEmpty(c, 204);
  });
}

export function registerSocialV3Routes(router: App, deps: AppDeps, backend: UserBackend): void {
  registerPrefsRoutes(router, deps, backend);
  registerConvRoutes(router, deps, backend);
  registerShareRoutes(router, deps, backend);
}
