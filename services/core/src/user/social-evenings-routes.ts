import type { Evening, EveningEvent, EveningGuest, EveningPage, EveningRecurrence, HomeFriend } from '@laststream/protocol/social';
import type { AppDeps } from '../deps.js';
import type { App, Ctx } from '../http/app-env.js';
import { queryParams, sendEmpty, sendJson } from '../http/respond.js';
import { createPartyRoom } from '../party/create-room.js';
import { DEFAULT_MAX_PARTICIPANTS } from '../party/protocol.js';
import { platform } from '../platform/index.js';
import { localSlotOf } from './evening-recurrence.js';
import type { UserBackend } from './repo.js';
import type { EveningChange, EveningFailure, EveningView, SeriesRuleInput } from './social-evenings-store.js';
import {
  eveningCreateSchema,
  eveningDeleteQuery,
  eveningGuestsSchema,
  eveningLeaveSchema,
  eveningListQuery,
  eveningResponseSchema,
  eveningUpdateSchema,
  type EveningUpdateBody,
  isEveningId,
} from './social-evenings-validation.js';
import { sessionOf } from './session.js';
import { emitSocialEvent } from './social-v2-events.js';
import { actorOf, type Actor } from './social-v2-routes.js';
import type { Card } from './social-v2-store.js';
import { parseWith, UserApiError } from './validation.js';

const OPEN_LEAD_MS = 15 * 60_000;
const OPEN_GRACE_MS = 2 * 60 * 60_000;

type ProfileOf = (pid: string) => Promise<HomeFriend | undefined>;

function profileOf(card: Card): HomeFriend {
  const profile: HomeFriend = {
    pid: card.pid,
    handle: { name: card.handle.name, tag: card.handle.tag, full: card.handle.full },
    avatarColor: card.avatarColor,
  };
  if (card.avatar !== undefined) profile.avatar = card.avatar;
  return profile;
}

function isPresent<T>(value: T | undefined): value is T {
  return value !== undefined;
}

function failureOf(outcome: EveningFailure): UserApiError {
  switch (outcome.result) {
    case 'evening_not_found':
      return new UserApiError(404, 'evening_not_found');
    case 'not_host':
      return new UserApiError(403, 'not_host');
    case 'not_friend':
      return new UserApiError(403, 'not_friend');
    case 'evening_closed':
      return new UserApiError(409, 'evening_closed');
    case 'too_many_evenings':
      return new UserApiError(429, 'too_many_evenings');
    case 'invalid_body':
      return new UserApiError(400, 'invalid_body');
  }
}

function eveningIdOf(raw: string): string {
  if (!isEveningId(raw)) throw new UserApiError(404, 'evening_not_found');
  return raw;
}

async function guestOf(guest: EveningView['guests'][number], profile: ProfileOf): Promise<EveningGuest | undefined> {
  const person = await profile(guest.pid);
  if (person === undefined) return undefined;
  const entry: EveningGuest = { profile: person, response: guest.response };
  if (guest.respondedAt !== null) entry.respondedAt = guest.respondedAt;
  return entry;
}

async function presentEvening(view: EveningView, profile: ProfileOf): Promise<Evening | undefined> {
  const host = await profile(view.hostPid);
  if (host === undefined) return undefined;
  const guests = (await Promise.all(view.guests.map((guest) => guestOf(guest, profile)))).filter(isPresent);
  const evening: Evening = {
    id: view.id,
    title: view.title,
    startsAt: view.startsAt,
    tz: view.tz,
    host,
    isHost: view.role === 'host',
    guests,
    status: view.status,
    overridden: view.overridden,
  };
  if (view.series !== null) {
    evening.seriesId = view.series.id;
    const recurrence: EveningRecurrence = { freq: 'weekly', interval: view.series.interval };
    if (view.series.untilAt !== null) recurrence.until = view.series.untilAt;
    evening.recurrence = recurrence;
  }
  if (!evening.isHost) evening.myResponse = view.myResponse;
  if (view.partyId !== null) evening.party = { partyId: view.partyId, title: view.title };
  return evening;
}

function seriesRuleOf(tz: string, startsAt: number, recurrence: EveningRecurrence): SeriesRuleInput {
  const slot = localSlotOf(tz, startsAt);
  return {
    tz,
    weekday: slot.weekday,
    localTime: slot.localTime,
    interval: recurrence.interval,
    untilAt: recurrence.until ?? null,
  };
}

function hostProfileOf(me: Actor): HomeFriend {
  const profile: HomeFriend = { pid: me.pid, handle: { name: me.handle.name, tag: me.handle.tag, full: me.handle.full }, avatarColor: me.avatarColor };
  if (me.avatar !== undefined) profile.avatar = me.avatar;
  return profile;
}

export function registerSocialEveningRoutes(router: App, deps: AppDeps, backend: UserBackend): void {
  const evenings = () => backend.socialEvenings();
  const social = () => backend.socialV2();
  const actor = (c: Ctx) => actorOf(c, backend.users(), social(), deps.secret);

  const emit = (pids: readonly string[], event: EveningEvent): void => emitSocialEvent(deps.socialEvents, pids, { t: 'evening', event });

  const unblocked = async (actorPid: string, pids: readonly string[]): Promise<string[]> => {
    const distinct = [...new Set(pids)];
    const kept = await Promise.all(distinct.map(async (pid) => pid === actorPid || !(await social().isBlockedEither(actorPid, pid))));
    return distinct.filter((_, index) => kept[index]);
  };

  const audienceOf = (view: EveningView, actorPid: string, except?: string): Promise<string[]> =>
    unblocked(
      actorPid,
      [view.hostPid, ...view.guests.filter((guest) => guest.response !== 'no').map((guest) => guest.pid)].filter((pid) => pid !== except),
    );

  const viewBefore = async (pid: string, id: string): Promise<EveningView | undefined> => {
    const outcome = await evenings().get(pid, id);
    return outcome.result === 'ok' ? outcome.evening : undefined;
  };

  const sendInvites = async (me: Actor, view: EveningView, pids: readonly string[]): Promise<void> => {
    const audience = await unblocked(me.pid, pids.filter((pid) => pid !== me.pid));
    emit(audience, { type: 'evening_invite', eveningId: view.id, title: view.title, startsAt: view.startsAt, tz: view.tz, host: hostProfileOf(me) });
  };

  const profilesOfRequest = (): ProfileOf => {
    const cache = new Map<string, Promise<HomeFriend | undefined>>();
    return (pid) => {
      let profile = cache.get(pid);
      if (profile === undefined) {
        profile = social()
          .card(pid)
          .then((card) => (card === undefined ? undefined : profileOf(card)));
        cache.set(pid, profile);
      }
      return profile;
    };
  };

  const presentOne = async (view: EveningView): Promise<Evening> => {
    const evening = await presentEvening(view, profilesOfRequest());
    if (evening === undefined) throw new UserApiError(404, 'evening_not_found');
    return evening;
  };

  const changeOf = async (viewer: string, id: string, body: EveningUpdateBody): Promise<EveningChange> => {
    const title = body.title === undefined ? {} : { title: body.title };
    if (body.scope === 'occurrence') {
      const startsAt = body.startsAt === undefined ? {} : { startsAt: body.startsAt };
      return { scope: 'occurrence', ...title, ...startsAt };
    }
    if (body.startsAt === undefined) return { scope: 'series', ...title };
    const current = await evenings().get(viewer, id);
    if (current.result !== 'ok' || current.evening.series === null) return { scope: 'series', ...title };
    return { scope: 'series', ...title, ...localSlotOf(current.evening.series.tz, body.startsAt) };
  };

  router.get('/social/evenings', async (c) => {
    const me = await actor(c);
    const query = parseWith(eveningListQuery, queryParams(c));
    const outcome = await evenings().list(me.pid, query, Date.now());
    if (outcome.result !== 'ok') throw failureOf(outcome);
    const profile = profilesOfRequest();
    const items = (await Promise.all(outcome.items.map((view) => presentEvening(view, profile)))).filter(isPresent);
    const page: EveningPage = { items, nextCursor: outcome.nextCursor };
    return sendJson(c, page);
  });

  router.get('/social/evenings/:id', async (c) => {
    const me = await actor(c);
    const outcome = await evenings().get(me.pid, eveningIdOf(String(c.req.param('id'))));
    if (outcome.result !== 'ok') throw failureOf(outcome);
    return sendJson(c, await presentOne(outcome.evening));
  });

  router.post('/social/evenings', async (c) => {
    const me = await actor(c);
    const body = parseWith(eveningCreateSchema, c.get('body'));
    const outcome = await evenings().create(
      me.pid,
      {
        title: body.title,
        startsAt: body.startsAt,
        tz: body.tz,
        guests: body.guests,
        series: body.recurrence === undefined ? undefined : seriesRuleOf(body.tz, body.startsAt, body.recurrence),
      },
      Date.now(),
    );
    if (outcome.result !== 'ok') throw failureOf(outcome);
    await sendInvites(
      me,
      outcome.evening,
      outcome.evening.guests.map((guest) => guest.pid),
    );
    return sendJson(c, await presentOne(outcome.evening), 201);
  });

  router.patch('/social/evenings/:id', async (c) => {
    const me = await actor(c);
    const id = eveningIdOf(String(c.req.param('id')));
    const body = parseWith(eveningUpdateSchema, c.get('body'));
    const outcome = await evenings().update(me.pid, id, await changeOf(me.pid, id, body), Date.now());
    if (outcome.result !== 'ok') throw failureOf(outcome);
    if (outcome.evening !== null) emit(await audienceOf(outcome.evening, me.pid), { type: 'evening_update', eveningId: id, change: 'updated' });
    for (const gone of outcome.removed ?? []) {
      emit(await unblocked(me.pid, [gone.hostPid, ...gone.pids]), { type: 'evening_update', eveningId: gone.eveningId, change: 'cancelled' });
    }
    return sendEmpty(c);
  });

  router.delete('/social/evenings/:id', async (c) => {
    const me = await actor(c);
    const id = eveningIdOf(String(c.req.param('id')));
    const query = parseWith(eveningDeleteQuery, queryParams(c));
    const before = await viewBefore(me.pid, id);
    const outcome = await evenings().cancel(me.pid, id, query.scope, Date.now());
    if (outcome.result !== 'ok') throw failureOf(outcome);
    if (before !== undefined) emit(await audienceOf(before, me.pid), { type: 'evening_update', eveningId: id, change: 'cancelled' });
    return sendEmpty(c);
  });

  router.post('/social/evenings/:id/guests', async (c) => {
    const me = await actor(c);
    const id = eveningIdOf(String(c.req.param('id')));
    const body = parseWith(eveningGuestsSchema, c.get('body'));
    const before = await viewBefore(me.pid, id);
    const outcome = await evenings().addGuests(me.pid, id, body.pids, Date.now());
    if (outcome.result !== 'ok') throw failureOf(outcome);
    const after = await viewBefore(me.pid, id);
    if (after !== undefined) {
      const known = new Set(before?.guests.map((guest) => guest.pid));
      await sendInvites(
        me,
        after,
        after.guests.map((guest) => guest.pid).filter((pid) => !known.has(pid)),
      );
    }
    return sendEmpty(c);
  });

  router.delete('/social/evenings/:id/guests/:pid', async (c) => {
    const me = await actor(c);
    const id = eveningIdOf(String(c.req.param('id')));
    const pid = String(c.req.param('pid'));
    const before = await viewBefore(me.pid, id);
    const outcome = await evenings().removeGuest(me.pid, id, pid, Date.now());
    if (outcome.result !== 'ok') throw failureOf(outcome);
    if (before?.guests.some((guest) => guest.pid === pid) === true) {
      emit(await unblocked(me.pid, [pid]), { type: 'evening_update', eveningId: id, change: 'cancelled' });
      emit(await audienceOf(before, me.pid, pid), { type: 'evening_update', eveningId: id, change: 'updated' });
    }
    return sendEmpty(c);
  });

  router.put('/social/evenings/:id/response', async (c) => {
    const me = await actor(c);
    const id = eveningIdOf(String(c.req.param('id')));
    const body = parseWith(eveningResponseSchema, c.get('body'));
    const outcome = await evenings().respond(me.pid, id, body.response, Date.now());
    if (outcome.result !== 'ok') throw failureOf(outcome);
    const view = await viewBefore(me.pid, id);
    if (view !== undefined) emit(await audienceOf(view, me.pid, me.pid), { type: 'evening_response', eveningId: id, pid: me.pid, response: body.response });
    return sendEmpty(c);
  });

  router.post('/social/evenings/:id/leave', async (c) => {
    const me = await actor(c);
    const id = eveningIdOf(String(c.req.param('id')));
    const body = parseWith(eveningLeaveSchema, c.get('body'));
    const before = await viewBefore(me.pid, id);
    const outcome = await evenings().leave(me.pid, id, body.scope, Date.now());
    if (outcome.result !== 'ok') throw failureOf(outcome);
    if (before !== undefined) emit(await audienceOf(before, me.pid, me.pid), { type: 'evening_response', eveningId: id, pid: me.pid, response: 'no' });
    return sendEmpty(c);
  });

  router.post('/social/evenings/:id/stop', async (c) => {
    const me = await actor(c);
    const id = eveningIdOf(String(c.req.param('id')));
    const before = await viewBefore(me.pid, id);
    const outcome = await evenings().stop(me.pid, id, Date.now());
    if (outcome.result !== 'ok') throw failureOf(outcome);
    if (before !== undefined) emit(await audienceOf(before, me.pid), { type: 'evening_update', eveningId: id, change: 'cancelled' });
    return sendEmpty(c);
  });

  router.post('/social/evenings/:id/open', async (c) => {
    const me = await actor(c);
    const id = eveningIdOf(String(c.req.param('id')));
    const found = await evenings().get(me.pid, id);
    if (found.result !== 'ok') throw failureOf(found);
    const view = found.evening;
    if (view.role !== 'host') throw new UserApiError(403, 'not_host');
    if (view.status === 'cancelled') throw new UserApiError(409, 'evening_closed');
    if (view.partyId !== null) return sendJson(c, await presentOne(view));
    const now = Date.now();
    if (now < view.startsAt - OPEN_LEAD_MS || now > view.startsAt + OPEN_GRACE_MS) throw new UserApiError(409, 'evening_not_open');
    const party = deps.party ?? platform().createPartyBackend?.();
    if (party === undefined) throw new UserApiError(501, 'party_unavailable');

    const session = await sessionOf(backend.users(), c);
    const profile = await backend.users().findProfile(session.account.id, c.req.header('x-profile-id') ?? '');
    if (profile === undefined) throw new UserApiError(404, 'profile_not_found');
    let created: Awaited<ReturnType<typeof createPartyRoom>>;
    try {
      created = await createPartyRoom(
        backend,
        party,
        { account: session.account, profile },
        {
          visibility: 'private',
          title: view.title,
          poster: null,
          language: null,
          media: { type: 'movie' },
          fingerprint: null,
          maxParticipants: DEFAULT_MAX_PARTICIPANTS,
        },
      );
    } catch (err) {
      if (err instanceof UserApiError && err.code === 'too_many_rooms') {
        const raced = await viewBefore(me.pid, id);
        if (raced?.partyId != null) return sendJson(c, await presentOne(raced));
      }
      throw err;
    }
    const effective = await evenings().attachParty(id, created.id);
    if (effective !== created.id) {
      await party
        .room(created.id)
        .close(session.account.id)
        .catch(() => undefined);
      await backend.social().deletePartyRoom(created.id);
      if (effective === undefined) throw new UserApiError(404, 'evening_not_found');
      const winner = await viewBefore(me.pid, id);
      if (winner === undefined) throw new UserApiError(404, 'evening_not_found');
      return sendJson(c, await presentOne(winner));
    }
    const opened = await viewBefore(me.pid, id);
    if (opened === undefined) throw new UserApiError(404, 'evening_not_found');
    emit(await audienceOf(opened, me.pid), { type: 'evening_open', eveningId: id, party: { partyId: created.id, title: opened.title } });
    return sendJson(c, await presentOne(opened));
  });
}
