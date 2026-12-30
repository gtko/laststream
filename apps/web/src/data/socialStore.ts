import { isKidProfile, isServerMode } from './auth';
import { requireBase } from './config';
import { UserApiError, type MediaKind } from './userApi';
import * as api from './socialV2Api';
import { userStore } from './userStore';
import type {
  Conversation, FriendRequest, FriendView, FriendsResponse, MediaRef, Message, MessageContext, Note, RequestOutcome, SocialMe, Status,
} from './socialV2Api';
import * as v3 from './socialV3Api';
import type {
  ActivityItem, BlockedPerson, ConversationV3, FriendV3, GroupConversation, JoinAnswer, ListDetail, ListItemInput, ListSummary, MediaQuery,
  MessageV3, NewMessage, PartyInviteSender, PrefsPatch, ProfilePatch, Reaction, RelationPatch, ReportInput, ShareInput, SocialPrefs,
  SocialProfile, Poll, TagResult,
} from './socialV3Api';
import { handleEveningEvent, resetEvenings } from './eveningsStore';
import { createSocialLive, type LiveEvent, type LiveStatus, type SocialLive } from './socialLive';

export const MESSAGE_MAX = 1000;
const TYPING_MS = 5_000;
const TYPING_SEND_MIN_MS = 3_000;
const TYPING_MUTE_MS = 60_000;

export type NoteListener = (media: MediaRef, note: Note) => void;
export type NoteRemovedListener = (media: MediaRef, id: string) => void;
export type JoinAnswerListener = (ev: { pid: string; accept: boolean; partyId?: string }) => void;
export type PartyInviteListener = (ev: { from: PartyInviteSender; partyId: string; title: string }) => void;

export type CinemaUntil = 'film' | 'always' | number;
export const CINEMA_ELEMENTS = ['bubbles', 'notes', 'markers', 'friendsPresence', 'myPresence', 'partyRequests'] as const;
export type CinemaElement = (typeof CINEMA_ELEMENTS)[number];
export const DEFAULT_CINEMA_HIDDEN: CinemaElement[] = ['bubbles', 'notes', 'markers'];

export interface CinemaState {
  active: boolean;
  until: CinemaUntil | null;
  since: number | null;
  hidden: CinemaElement[];
  queue: MessageV3[];
  count: number;
}

export interface SocialState {
  me: SocialMe | null;
  status: Status;
  friends: FriendV3[];
  household: FriendV3[];
  incoming: FriendRequest[];
  outgoing: FriendRequest[];
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  live: LiveStatus;
  unread: number;
  badge: number;
  groups: ConversationV3[];
  threads: Record<string, MessageV3[]>;
  typing: Record<string, Record<string, number>>;
  profile: SocialProfile | null;
  prefs: SocialPrefs | null;
  blocked: BlockedPerson[];
  joinRequests: FriendView[];
  lists: ListSummary[];
  listDetails: Record<string, ListDetail>;
  activity: ActivityItem[];
  cinema: CinemaState;
}

type Base = Omit<SocialState, 'unread' | 'badge'>;
type Person = { handle: Conversation['handle']; avatarColor: string; avatar?: string };

export function initialCinemaState(): CinemaState {
  return { active: false, until: null, since: null, hidden: [...DEFAULT_CINEMA_HIDDEN], queue: [], count: 0 };
}

export function initialSocialState(): SocialState {
  return withCounts({
    me: null, status: 'online', friends: [], household: [], incoming: [], outgoing: [], conversations: [], messages: {}, live: 'idle',
    groups: [], threads: {}, typing: {}, profile: null, prefs: null, blocked: [], joinRequests: [], lists: [], listDetails: {},
    activity: [], cinema: initialCinemaState(),
  });
}

function withCounts(b: Base): SocialState {
  const unread = b.conversations.reduce((n, c) => n + c.unread, 0) + b.groups.reduce((n, g) => n + g.unread, 0);
  return { ...b, unread, badge: b.incoming.length + unread };
}

const removePid = <T extends { pid: string }>(list: T[], pid: string): T[] => list.filter((x) => x.pid !== pid);
const upsertPid = <T extends { pid: string }>(list: T[], item: T): T[] =>
  list.some((x) => x.pid === item.pid) ? list.map((x) => (x.pid === item.pid ? item : x)) : [...list, item];

function removeRequests(b: Base, pid: string): Base {
  return { ...b, incoming: removePid(b.incoming, pid), outgoing: removePid(b.outgoing, pid) };
}

function placeFriend(b: Base, f: FriendV3): Base {
  const friends = removePid(b.friends, f.pid);
  const household = removePid(b.household, f.pid);
  return f.household
    ? { ...b, friends, household: upsertPid(household, f) }
    : { ...b, friends: upsertPid(friends, f), household };
}

function befriend(b: Base, f: FriendV3): Base {
  return placeFriend(removeRequests(b, f.pid), f);
}

function withFriendLists(b: Base, r: FriendsResponse): Base {
  return { ...b, friends: r.friends, household: r.household, incoming: r.incoming, outgoing: r.outgoing };
}

function findPerson(b: Base, pid: string): Person | undefined {
  const f = b.friends.find((x) => x.pid === pid) ?? b.household.find((x) => x.pid === pid)
    ?? b.incoming.find((x) => x.pid === pid) ?? b.outgoing.find((x) => x.pid === pid);
  return f ? { handle: f.handle, avatarColor: f.avatarColor, ...(f.avatar ? { avatar: f.avatar } : {}) } : undefined;
}

export const WATCHING_IDLE_MS = 10 * 60_000;
const IDLE_CHECK_MS = 30_000;

export function expireIdleWatching(s: SocialState, now: number = Date.now()): SocialState {
  const idle = (f: FriendV3): boolean => f.watching?.movedAt !== undefined && now - f.watching.movedAt > WATCHING_IDLE_MS;
  if (!s.friends.some(idle) && !s.household.some(idle)) return s;
  const strip = (f: FriendV3): FriendV3 => {
    if (!idle(f)) return f;
    const out = { ...f };
    delete out.watching;
    return out;
  };
  return { ...s, friends: s.friends.map(strip), household: s.household.map(strip) };
}

const byLastDesc = (a: { last?: Message }, b: { last?: Message }): number => (b.last?.createdAt ?? 0) - (a.last?.createdAt ?? 0);

const isGroupEntry = (c: ConversationV3): c is GroupConversation => 'group' in c && c.group !== undefined;

function splitConversations(list: ConversationV3[]): { conversations: Conversation[]; groups: ConversationV3[] } {
  return {
    conversations: list.filter((c): c is Conversation => !isGroupEntry(c)).sort(byLastDesc),
    groups: list.filter(isGroupEntry).sort(byLastDesc),
  };
}

export function mergeMessages<T extends Message>(a: T[], b: T[]): T[] {
  const map = new Map<string, T>();
  for (const m of [...a, ...b]) map.set(m.id, m);
  return [...map.values()].sort((x, y) => x.createdAt - y.createdAt);
}

export function mergeActivity(a: ActivityItem[], b: ActivityItem[]): ActivityItem[] {
  const map = new Map<string, ActivityItem>();
  for (const x of [...a, ...b]) map.set(x.id, x);
  return [...map.values()].sort((x, y) => y.at - x.at);
}

const dmConv = (pid: string): string => `dm:${pid}`;
const groupConv = (id: string): string => `g:${id}`;
const isGroupConv = (conv: string): boolean => conv.startsWith('g:');

export function convOf(m: Message, me: string): string {
  const c = (m as Partial<MessageV3>).conv;
  if (typeof c === 'string' && c !== '') return c;
  return dmConv((m.from === me ? m.to : m.from) ?? '');
}

export function toV3(m: Message, me: string): MessageV3 {
  const x = m as Partial<MessageV3>;
  return { ...m, conv: convOf(m, me), kind: x.kind ?? 'text', reactions: x.reactions ?? [] };
}

function patchThread(threads: Record<string, MessageV3[]>, conv: string, fn: (m: MessageV3) => MessageV3): Record<string, MessageV3[]> {
  const list = threads[conv];
  return list ? { ...threads, [conv]: list.map(fn) } : threads;
}

function threadWith(threads: Record<string, MessageV3[]>, conv: string, m: MessageV3): Record<string, MessageV3[]> {
  const cached = threads[conv];
  return cached ? { ...threads, [conv]: mergeMessages(cached, [m]) } : threads;
}

function without<V>(rec: Record<string, V>, key: string): Record<string, V> {
  const out = { ...rec };
  delete out[key];
  return out;
}

export function cinemaOn(c: CinemaState, now: number): boolean {
  return c.active && !(typeof c.until === 'number' && now >= c.until);
}

function withQueue(b: Base, m: MessageV3, incoming: boolean, now: number): Base {
  if (!incoming || !cinemaOn(b.cinema, now) || b.cinema.queue.some((x) => x.id === m.id)) return b;
  const queue = [...b.cinema.queue, m];
  return { ...b, cinema: { ...b.cinema, queue, count: queue.length } };
}

function applyMessage(b: Base, m: Message, now: number): Base {
  const me = b.me?.pid ?? '';
  const conv = convOf(m, me);
  if (isGroupConv(conv)) return applyGroupMessage(b, m, me, now);
  const peer = (m.from === me ? m.to : m.from) ?? '';
  const cached = b.messages[peer];
  const duplicate = cached?.some((x) => x.id === m.id) ?? false;
  const messages = cached ? { ...b.messages, [peer]: mergeMessages(cached, [m]) } : b.messages;
  const incoming = m.from !== me && !duplicate;
  const known = b.conversations.find((c) => c.pid === peer);
  let conversations: Conversation[];
  if (known) {
    conversations = b.conversations.map((c) => (c.pid === peer ? { ...c, last: m, unread: c.unread + (incoming ? 1 : 0) } : c));
  } else {
    const who = findPerson(b, peer);
    conversations = who
      ? [...b.conversations, { conv: dmConv(peer), pid: peer, handle: who.handle, avatarColor: who.avatarColor, ...(who.avatar ? { avatar: who.avatar } : {}), last: m, unread: incoming ? 1 : 0 }]
      : b.conversations;
  }
  const v = toV3(m, me);
  return withQueue({
    ...b, messages, conversations: [...conversations].sort(byLastDesc), threads: threadWith(b.threads, conv, v),
  }, v, incoming, now);
}

function applyGroupMessage(b: Base, m: Message, me: string, now: number): Base {
  const v = toV3(m, me);
  const cached = b.threads[v.conv];
  const duplicate = cached?.some((x) => x.id === m.id) ?? false;
  const incoming = m.from !== me && !duplicate;
  const groups = b.groups.some((g) => g.conv === v.conv)
    ? b.groups.map((g) => (g.conv === v.conv ? { ...g, last: v, unread: g.unread + (incoming ? 1 : 0) } : g)).sort(byLastDesc)
    : b.groups;
  return withQueue({ ...b, groups, threads: threadWith(b.threads, v.conv, v) }, v, incoming, now);
}

function markSentRead(messages: Record<string, Message[]>, me: string | undefined, pid: string, at: number): Record<string, Message[]> {
  const list = messages[pid];
  if (!list) return messages;
  return {
    ...messages,
    [pid]: list.map((m) => (m.from === me && m.to === pid && m.readAt === undefined && m.createdAt <= at ? { ...m, readAt: at } : m)),
  };
}

export function setTyping(t: Record<string, Record<string, number>>, conv: string, pid: string, expiresAt: number): Record<string, Record<string, number>> {
  return { ...t, [conv]: { ...t[conv], [pid]: expiresAt } };
}

export function pruneTyping(t: Record<string, Record<string, number>>, now: number): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const [conv, by] of Object.entries(t)) {
    const kept = Object.fromEntries(Object.entries(by).filter(([, exp]) => exp > now));
    if (Object.keys(kept).length > 0) out[conv] = kept;
  }
  return out;
}

export function typingPids(s: SocialState, conv: string, now: number = Date.now()): string[] {
  return Object.entries(s.typing[conv] ?? {}).filter(([, exp]) => exp > now).map(([pid]) => pid);
}

export function reduceLiveEvent(s: SocialState, ev: LiveEvent, now: number = Date.now()): SocialState {
  switch (ev.t) {
    case 'pong':
    case 'evening':
    case 'note':
    case 'note_removed':
    case 'list':
    case 'join_answer':
    case 'party_invite':
      return s;
    case 'presence':
      return withCounts(placeFriend(s, ev.friend));
    case 'friend':
      return withCounts(befriend(s, ev.friend));
    case 'unfriend':
      return withCounts({ ...s, friends: removePid(s.friends, ev.pid), household: removePid(s.household, ev.pid) });
    case 'request':
      return withCounts({ ...s, incoming: upsertPid(s.incoming, ev.request) });
    case 'read':
      return withCounts({ ...s, messages: markSentRead(s.messages, s.me?.pid, ev.pid, ev.at) });
    case 'message':
      return withCounts(applyMessage(s, ev.message, now));
    case 'typing':
      if (ev.pid === s.me?.pid) return s;
      return { ...s, typing: setTyping(pruneTyping(s.typing, now), ev.conv, ev.pid, now + TYPING_MS) };
    case 'reaction':
      return { ...s, threads: patchThread(s.threads, ev.conv, (m) => (m.id === ev.id ? { ...m, reactions: ev.reactions } : m)) };
    case 'poll':
      return { ...s, threads: patchThread(s.threads, ev.conv, (m) => (m.poll?.id === ev.poll.id ? { ...m, poll: ev.poll } : m)) };
    case 'join_request':
      return { ...s, joinRequests: upsertPid(s.joinRequests, ev.from) };
    case 'activity':
      return { ...s, activity: mergeActivity(s.activity, [ev.item]) };
  }
}

let state: SocialState = initialSocialState();
const subs = new Set<(s: SocialState) => void>();
const noteSubs = new Set<NoteListener>();
const noteRemovedSubs = new Set<NoteRemovedListener>();
const joinAnswerSubs = new Set<JoinAnswerListener>();
const partyInviteSubs = new Set<PartyInviteListener>();
let live: SocialLive | null = null;
let epoch = 0;
const timers = new Set<ReturnType<typeof setTimeout>>();
let cinemaTimer: ReturnType<typeof setTimeout> | null = null;
let idleTimer: ReturnType<typeof setInterval> | null = null;
const lastTypingSent = new Map<string, number>();

function commit(next: SocialState): void {
  state = next;
  subs.forEach((f) => {
    try { f(state); } catch {}
  });
}

function later(fn: () => void, ms: number): void {
  const t = setTimeout(() => { timers.delete(t); fn(); }, ms);
  timers.add(t);
}

function clearTimers(): void {
  timers.forEach((t) => clearTimeout(t));
  timers.clear();
}

function clearCinemaTimer(): void {
  if (cinemaTimer !== null) clearTimeout(cinemaTimer);
  cinemaTimer = null;
}

export function getState(): SocialState {
  return state;
}

export function subscribe(fn: (s: SocialState) => void): () => void {
  subs.add(fn);
  return () => { subs.delete(fn); };
}

export function onNote(cb: NoteListener): () => void {
  noteSubs.add(cb);
  return () => { noteSubs.delete(cb); };
}

export function onNoteRemoved(cb: NoteRemovedListener): () => void {
  noteRemovedSubs.add(cb);
  return () => { noteRemovedSubs.delete(cb); };
}

export function onJoinAnswer(cb: JoinAnswerListener): () => void {
  joinAnswerSubs.add(cb);
  return () => { joinAnswerSubs.delete(cb); };
}

export function onPartyInvite(cb: PartyInviteListener): () => void {
  partyInviteSubs.add(cb);
  return () => { partyInviteSubs.delete(cb); };
}

async function run<T>(req: () => Promise<T>, apply?: (r: T) => Partial<SocialState>): Promise<T> {
  const e = epoch;
  const r = await req();
  if (epoch === e && apply) commit(withCounts({ ...state, ...apply(r) }));
  return r;
}

export function withLocalAvatar(me: SocialMe): SocialMe {
  if (me.avatar) return me;
  let local: unknown;
  try {
    local = userStore.currentProfile().avatar;
  } catch {
    local = undefined;
  }
  return typeof local === 'string' && local !== '' ? { ...me, avatar: local } : me;
}

export function setMyAvatar(avatar: string | null): void {
  const next = typeof avatar === 'string' && avatar !== '' ? avatar : undefined;
  try {
    userStore.currentProfile().avatar = next ?? null;
  } catch {
  }
  const withAvatar = <T extends { avatar?: string }>(x: T): T => {
    const { avatar: _old, ...rest } = x;
    return (next ? { ...rest, avatar: next } : rest) as T;
  };
  commit({ ...state, me: state.me && withAvatar(state.me), profile: state.profile && withAvatar(state.profile) });
}

export function myAvatar(): string | null {
  return state.me?.avatar ?? null;
}

export async function refresh(): Promise<void> {
  const e = epoch;
  const [rawMe, lists, convs] = await Promise.all([api.getMe(), api.getFriends(), v3.listConversations()]);
  const me = withLocalAvatar(rawMe);
  if (epoch !== e) return;
  commit(withCounts({
    ...withFriendLists(state, lists),
    me,
    status: me.status,
    ...splitConversations(convs.conversations),
  }));
}

async function refreshLists(): Promise<void> {
  if (!state.me) return refresh();
  const e = epoch;
  const [lists, convs] = await Promise.all([api.getFriends(), v3.listConversations()]);
  if (epoch !== e) return;
  commit(withCounts({ ...withFriendLists(state, lists), ...splitConversations(convs.conversations) }));
}

const resync = (): Promise<void> => refreshLists().catch(() => undefined);

export async function setStatus(status: Status): Promise<void> {
  const e = epoch;
  const r = await api.putStatus(status);
  if (epoch !== e) return;
  commit(withCounts({ ...state, status: r.status, me: state.me && { ...state.me, status: r.status } }));
}

export async function sendRequest(handle: string): Promise<RequestOutcome> {
  const e = epoch;
  const out = await api.sendFriendRequest(handle);
  if (epoch !== e) return out;
  if ('friend' in out) commit(withCounts(befriend(state, out.friend)));
  else commit(withCounts({ ...state, outgoing: upsertPid(state.outgoing, out.request) }));
  return out;
}

export async function accept(pid: string): Promise<FriendView> {
  const e = epoch;
  const { friend } = await api.acceptFriendRequest(pid);
  if (epoch !== e) return friend;
  commit(withCounts(befriend(state, friend)));
  return friend;
}

export async function decline(pid: string): Promise<void> {
  const e = epoch;
  await api.declineFriendRequest(pid);
  if (epoch !== e) return;
  commit(withCounts(removeRequests(state, pid)));
}

export async function removeFriend(pid: string): Promise<void> {
  const e = epoch;
  await api.removeFriend(pid);
  if (epoch !== e) return;
  commit(withCounts({ ...state, friends: removePid(state.friends, pid), household: removePid(state.household, pid) }));
}

function receive(m: Message): void {
  commit(withCounts(applyMessage(state, m, Date.now())));
  const me = state.me?.pid ?? '';
  const conv = convOf(m, me);
  if (isGroupConv(conv)) {
    if (!state.groups.some((g) => g.conv === conv)) void resync();
    return;
  }
  const peer = m.from === state.me?.pid ? m.to : m.from;
  if (!state.conversations.some((c) => c.pid === peer)) void resync();
}

export async function sendMessage(pid: string, body: string, context?: MessageContext): Promise<Message> {
  const text = body.trim();
  if (text === '' || Array.from(text).length > MESSAGE_MAX) throw new UserApiError(400, 'invalid_body');
  const e = epoch;
  const { message } = await api.sendMessage(pid, text, context);
  if (epoch !== e) return message;
  receive(message);
  return message;
}

export async function markRead(pid: string): Promise<void> {
  const e = epoch;
  await api.markMessagesRead(pid);
  if (epoch !== e) return;
  const now = Date.now();
  const list = state.messages[pid];
  commit(withCounts({
    ...state,
    conversations: state.conversations.map((c) => (c.pid === pid ? { ...c, unread: 0 } : c)),
    messages: list
      ? { ...state.messages, [pid]: list.map((m) => (m.from === pid && m.readAt === undefined ? { ...m, readAt: now } : m)) }
      : state.messages,
  }));
}

export async function loadMessages(pid: string, o: { before?: number; limit?: number } = {}): Promise<Message[]> {
  const e = epoch;
  const { messages } = await api.getMessages(pid, o);
  if (epoch !== e) return [];
  const merged = mergeMessages(state.messages[pid] ?? [], messages);
  commit(withCounts({ ...state, messages: { ...state.messages, [pid]: merged } }));
  return merged;
}

const withProfile = (p: SocialProfile): Partial<SocialState> => ({
  profile: p,
  me: state.me && { ...state.me, handle: p.handle, avatarColor: p.avatarColor, ...(p.avatar ? { avatar: p.avatar } : {}) },
});

export const loadProfile = (): Promise<SocialProfile> => run(v3.getProfile, withProfile);

export const saveProfile = (patch: ProfilePatch): Promise<SocialProfile> => run(() => v3.updateProfile(patch), withProfile);

export const rerollTag = (): Promise<TagResult> => run(v3.rerollTag, (r) => ({
  me: state.me && { ...state.me, handle: r.handle },
  profile: state.profile && { ...state.profile, handle: r.handle, tagChangeableAt: r.tagChangeableAt },
}));

export const loadPrefs = (): Promise<SocialPrefs> => run(v3.getPrefs, (p) => ({ prefs: p }));
export const savePrefs = (patch: PrefsPatch): Promise<SocialPrefs> => run(() => v3.updatePrefs(patch), (p) => ({ prefs: p }));

export const saveRelation = (pid: string, patch: RelationPatch): Promise<FriendV3> =>
  run(() => v3.updateRelation(pid, patch), (f) => {
    const prev = state.friends.find((x) => x.pid === pid) ?? state.household.find((x) => x.pid === pid);
    return placeFriend(state, { ...prev, ...f });
  });

export const block = (pid: string): Promise<void> => run(() => v3.blockUser(pid), () => {
  const who = findPerson(state, pid);
  const already = state.blocked.some((x) => x.pid === pid);
  return {
    incoming: removePid(state.incoming, pid),
    outgoing: removePid(state.outgoing, pid),
    friends: removePid(state.friends, pid),
    household: removePid(state.household, pid),
    blocked: who && !already ? [...state.blocked, { pid, handle: who.handle }] : state.blocked,
  };
});

export const unblock = (pid: string): Promise<void> => run(() => v3.unblockUser(pid), () => ({ blocked: removePid(state.blocked, pid) }));
export const report = (input: ReportInput): Promise<void> => run(() => v3.reportUser(input));

export const requestJoin = (pid: string): Promise<void> => run(() => v3.requestJoin(pid));

export const answerJoin = (pid: string, answer: JoinAnswer): Promise<void> =>
  run(() => v3.answerJoin(pid, answer), () => ({ joinRequests: removePid(state.joinRequests, pid) }));

export const createGroup = (name: string, members: string[]): Promise<ConversationV3> =>
  run(() => v3.createGroup({ name, members }), (g) => ({
    groups: [...state.groups.filter((x) => x.conv !== g.conv), g].sort(byLastDesc),
  }));

export async function updateGroup(id: string, patch: { name?: string; add?: string[]; remove?: string[] }): Promise<void> {
  const e = epoch;
  await v3.updateGroup(id, patch);
  if (epoch !== e) return;
  await refreshLists();
}

export const leaveGroup = (id: string): Promise<void> => run(() => v3.leaveGroup(id), () => {
  const conv = groupConv(id);
  return { groups: state.groups.filter((g) => g.conv !== conv), threads: without(state.threads, conv), typing: without(state.typing, conv) };
});

export async function loadThread(conv: string, o: { before?: number; limit?: number } = {}): Promise<MessageV3[]> {
  const e = epoch;
  const { messages } = await v3.getConvMessages(conv, o);
  if (epoch !== e) return [];
  const merged = mergeMessages(state.threads[conv] ?? [], messages);
  commit(withCounts({ ...state, threads: { ...state.threads, [conv]: merged } }));
  return merged;
}

export async function sendToConv(conv: string, input: NewMessage): Promise<MessageV3> {
  if ((input.kind as string) === 'party') throw new UserApiError(400, 'invalid_kind');
  const body = input.body?.trim();
  if (body !== undefined && Array.from(body).length > MESSAGE_MAX) throw new UserApiError(400, 'invalid_body');
  if (input.kind === 'text' && (body === undefined || body === '')) throw new UserApiError(400, 'invalid_body');
  const e = epoch;
  const { message } = await v3.sendConvMessage(conv, { ...input, ...(body !== undefined ? { body } : {}) });
  if (epoch !== e) return message;
  receive(message);
  return message;
}

export const markConvRead = (conv: string): Promise<void> => run(() => v3.markConvRead(conv), () => ({
  conversations: state.conversations.map((c) => (dmConv(c.pid) === conv ? { ...c, unread: 0 } : c)),
  groups: state.groups.map((g) => (g.conv === conv ? { ...g, unread: 0 } : g)),
}));

export const react = (conv: string, id: string, emoji: string): Promise<Reaction[]> =>
  run(() => v3.toggleReaction(conv, id, emoji), (r) => ({
    threads: patchThread(state.threads, conv, (m) => (m.id === id ? { ...m, reactions: r.reactions } : m)),
  })).then((r) => r.reactions);

export const vote = (conv: string, pollId: string, optionId: string): Promise<Poll> =>
  run(() => v3.votePoll(conv, pollId, optionId), (r) => ({
    threads: patchThread(state.threads, conv, (m) => (m.poll?.id === pollId ? { ...m, poll: r.poll } : m)),
  })).then((r) => r.poll);

export function notifyTyping(conv: string): void {
  const now = Date.now();
  const last = lastTypingSent.get(conv);
  if (last !== undefined && now - last < TYPING_SEND_MIN_MS) return;
  lastTypingSent.set(conv, now);
  void v3.sendTyping(conv).catch((e: { status?: number }) => {
    if (e && (e.status === 403 || e.status === 404)) lastTypingSent.set(conv, Date.now() + TYPING_MUTE_MS);
  });
}

export async function share(input: ShareInput): Promise<MessageV3[]> {
  const e = epoch;
  const { messages } = await v3.shareTo(input);
  if (epoch === e) messages.forEach((m) => receive(m));
  return messages;
}

export const loadLists = (): Promise<ListSummary[]> => run(v3.getLists, (r) => ({ lists: r.lists })).then((r) => r.lists);
export const createList = (name: string, members: string[]): Promise<ListSummary> =>
  run(() => v3.createList({ name, members }), (l) => ({ lists: [...state.lists.filter((x) => x.id !== l.id), l] }));
export const loadList = (id: string): Promise<ListDetail> =>
  run(() => v3.getList(id), (d) => ({ listDetails: { ...state.listDetails, [id]: d } }));

async function mutateList(id: string, op: () => Promise<unknown>): Promise<void> {
  const e = epoch;
  await op();
  if (epoch !== e) return;
  await Promise.all([loadList(id), loadLists()]);
}

export const updateList = (id: string, patch: { name?: string; add?: string[]; remove?: string[] }): Promise<void> =>
  mutateList(id, () => v3.updateList(id, patch));
export const addToList = (id: string, item: ListItemInput): Promise<void> => mutateList(id, () => v3.addListItem(id, item));
export const removeFromList = (id: string, type: MediaKind, tmdbId: number): Promise<void> =>
  mutateList(id, () => v3.removeListItem(id, type, tmdbId));

export const loadActivity = (o: { before?: number; limit?: number } = {}): Promise<ActivityItem[]> =>
  run(() => v3.getActivity(o), (r) => ({ activity: mergeActivity(state.activity, r.items) })).then(() => state.activity);

function sanitizeHidden(list: readonly string[]): CinemaElement[] {
  const known = new Set<string>(CINEMA_ELEMENTS);
  return [...new Set(list)].filter((x): x is CinemaElement => known.has(x));
}

export function startCinema(until: CinemaUntil, hidden?: readonly CinemaElement[]): void {
  const now = Date.now();
  if (typeof until === 'number' && until <= now) return;
  clearCinemaTimer();
  if (typeof until === 'number') cinemaTimer = setTimeout(() => { cinemaTimer = null; endCinema(); }, until - now);
  commit(withCounts({
    ...state,
    cinema: {
      active: true, until, since: now, hidden: hidden ? sanitizeHidden(hidden) : state.cinema.hidden, queue: [], count: 0,
    },
  }));
}

export function endCinema(): { since: number | null; queue: MessageV3[] } {
  clearCinemaTimer();
  const { since, queue } = state.cinema;
  commit(withCounts({ ...state, cinema: { ...state.cinema, active: false, until: null, since: null, queue: [], count: 0 } }));
  return { since, queue };
}

export function setCinemaHidden(hidden: readonly CinemaElement[]): void {
  commit(withCounts({ ...state, cinema: { ...state.cinema, hidden: sanitizeHidden(hidden) } }));
}

export function cinemaMissedQuery(media: MediaQuery): { since: number; type: MediaKind; tmdbId: number; season?: number; episode?: number } | null {
  const since = state.cinema.since;
  return since === null ? null : { since, ...media };
}

function applyLive(ev: LiveEvent): void {
  switch (ev.t) {
    case 'note':
      noteSubs.forEach((cb) => {
        try { cb(ev.media, ev.note); } catch {}
      });
      return;
    case 'note_removed':
      noteRemovedSubs.forEach((cb) => {
        try { cb(ev.media, ev.id); } catch {}
      });
      return;
    case 'message':
      receive(ev.message);
      return;
    case 'list':
      if (state.listDetails[ev.listId]) void loadList(ev.listId).catch(() => undefined);
      void loadLists().catch(() => undefined);
      return;
    case 'join_answer':
      joinAnswerSubs.forEach((cb) => {
        try { cb({ pid: ev.pid, accept: ev.accept, partyId: ev.partyId }); } catch {}
      });
      return;
    case 'party_invite':
      partyInviteSubs.forEach((cb) => {
        try { cb({ from: ev.from, partyId: ev.partyId, title: ev.title }); } catch {}
      });
      return;
    case 'evening':
      handleEveningEvent(ev.event);
      return;
    case 'typing':
      commit(reduceLiveEvent(state, ev));
      later(() => commit(withCounts({ ...state, typing: pruneTyping(state.typing, Date.now()) })), TYPING_MS);
      return;
    default:
      commit(reduceLiveEvent(state, ev));
  }
}

export function start(): void {
  if (live || isKidProfile() || !isServerMode()) return;
  const e = ++epoch;
  live = createSocialLive({
    createTicket: () => api.createLiveTicket(),
    baseUrl: () => requireBase(),
    poll: () => (e === epoch ? resync() : Promise.resolve()),
    onEvent: (ev) => { if (e === epoch) applyLive(ev); },
    onStatus: (s) => {
      if (e !== epoch) return;
      commit({ ...state, live: s });
      if (s === 'open') void resync();
    },
  });
  live.start();
  idleTimer = setInterval(() => {
    const next = expireIdleWatching(state);
    if (next !== state) commit(next);
  }, IDLE_CHECK_MS);
}

export function stop(): void {
  epoch++;
  const l = live;
  live = null;
  l?.stop();
  if (idleTimer !== null) clearInterval(idleTimer);
  idleTimer = null;
  clearTimers();
  clearCinemaTimer();
  lastTypingSent.clear();
  resetEvenings();
  commit(initialSocialState());
}
