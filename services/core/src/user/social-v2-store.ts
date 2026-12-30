import { randomUUID } from 'node:crypto';
import { consumeRate } from './rate-hits.js';
import { drawNewHandleTag, revokeLegacyFriendship, settleGroupAfterLeave, syncProfileIdentity } from './social-handles.js';
import type { HomeFriend, HomeMedia, HomeRecommendation, HomeTitleProgress, HomeWatchingItem, MediaKind, RecommendationInput } from '@laststream/protocol/social';
import { MAX_FRIENDS, MAX_OUTGOING_REQUESTS, PRESENCE_TTL_MS, WATCHING_IDLE_MS } from './social-store.js';
import {
  type ActivityItem,
  type ActivityKind,
  type ActivityOptions,
  activityAudienceFilter,
  heatmapBuckets,
  isActivityRating,
  peerPidsFilter,
  utcDay,
} from './social-v2-activity.js';
import type { SqlDb } from './sql.js';

export type SocialStatus = 'online' | 'away' | 'dnd' | 'invisible';
type SeenStatus = 'online' | 'away' | 'dnd' | 'offline';

export interface Handle {
  name: string;
  tag: string;
  full: string;
}

export interface Watching {
  type: 'movie' | 'series';
  tmdbId: number;
  imdbId?: string;
  title: string;
  season?: number;
  episode?: number;
  poster?: string;
  pos: number;
  duration?: number;
  paused: boolean;
  at: number;
  movedAt?: number;
}

export interface CustomStatus {
  emoji?: string;
  text?: string;
  expiresAt?: number;
}

export type WatchingView = Omit<Watching, 'pos' | 'at'> & Partial<Pick<Watching, 'pos' | 'at'>>;

export interface SubjectView {
  pid: string;
  handle: Handle;
  avatarColor: string;
  avatar?: string;
  customStatus?: CustomStatus;
  status: SeenStatus;
  watching?: WatchingView;
  lastSeen?: number;
}

export interface FriendView extends SubjectView {
  household: boolean;
  favorite: boolean;
  nickname?: string;
  muted: boolean;
  hideActivity?: boolean;
}

export interface SocialPrefs {
  activityVisibility: 'friends' | 'favorites' | 'nobody';
  watchWith: 'open' | 'ask' | 'never';
  libraryVisibility: 'friends' | 'household' | 'private';
  messagesFrom: 'friends' | 'favorites' | 'household';
  historyVisible: boolean;
  antiSpoiler: boolean;
  playbackSocial: 'all' | 'messages' | 'cinema';
  notify: { messages: boolean; requests: boolean; parties: boolean; friendStarts: boolean; vibrate: boolean; sound: boolean };
}

const DEFAULT_SOCIAL_PREFS: SocialPrefs = {
  activityVisibility: 'friends',
  watchWith: 'ask',
  libraryVisibility: 'friends',
  messagesFrom: 'friends',
  historyVisible: true,
  antiSpoiler: true,
  playbackSocial: 'all',
  notify: { messages: true, requests: true, parties: true, friendStarts: false, vibrate: false, sound: false },
};

export type SocialPrefsPatch = Partial<Omit<SocialPrefs, 'notify'>> & { notify?: Partial<SocialPrefs['notify']> };

export interface RelationPatch {
  favorite?: boolean;
  nickname?: string | null;
  muted?: boolean;
  hideActivity?: boolean;
}

interface PresenceDelivery {
  pids: string[];
  friend: FriendView;
}

export interface FriendRequestView {
  pid: string;
  handle: Handle;
  avatarColor: string;
  avatar?: string;
  createdAt: number;
}

interface BannerView {
  tmdbId: number;
  type: 'movie' | 'series';
  backdrop: string;
  title: string;
  posY?: number;
}

export interface FavoriteView {
  tmdbId: number;
  type: 'movie' | 'series';
  title: string;
  poster?: string;
}

export interface ProfileStats {
  hoursWatched?: number;
  notes?: number;
  friends: number;
}

export interface SocialProfileView {
  pid: string;
  handle: Handle;
  avatarColor: string;
  avatar?: string;
  bio?: string;
  customStatus?: CustomStatus;
  banner?: BannerView;
  favorites: FavoriteView[];
  stats: ProfileStats;
  friendSince?: number;
  commonTitles?: number;
  mutualFriends?: number;
  tagChangeableAt?: number;
}

export interface ProfilePatch {
  name?: string;
  avatarColor?: string;
  bio?: string | null;
  customStatus?: CustomStatus | null;
  banner?: BannerView | null;
  favorites?: FavoriteView[];
}

export type TagOutcome = { result: 'ok'; tag: string } | { result: 'cooldown'; retryAfterSec: number } | { result: 'unknown' };

export const TAG_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_PROFILE_FAVORITES = 4;

export interface FriendsOverview {
  friends: FriendView[];
  household: FriendView[];
  incoming: FriendRequestView[];
  outgoing: FriendRequestView[];
}

interface HistoryItem {
  type: 'movie' | 'series';
  tmdbId: number;
  title?: string;
  poster?: string;
  season?: number;
  episode?: number;
  pos: number;
  duration?: number;
  watched: boolean;
  updatedAt: number;
}

export interface SharedLibraryItem {
  type: 'movie' | 'series';
  tmdbId: number | null;
  imdbId: string | null;
  title: string;
  poster: string | null;
  addedAt: string;
}

export interface PresenceChange {
  deliveries: PresenceDelivery[];
}

export type BlockOutcome = { result: 'self' } | { result: 'not_found' } | { result: 'household' } | { result: 'ok'; unlinked: boolean };
export type ReportOutcome = { result: 'self' } | { result: 'not_found' } | { result: 'rate_limited'; retryAfterSec: number } | { result: 'ok' };
export type JoinOutcome =
  | { result: 'self' }
  | { result: 'not_found' }
  | { result: 'not_allowed' }
  | { result: 'rate_limited'; retryAfterSec: number }
  | { result: 'ok'; from: FriendView; fresh: boolean };
export type HistoryOutcome = { result: 'unknown' } | { result: 'hidden' } | { result: 'ok'; items: HistoryItem[] };

export type RequestOutcome =
  | { result: 'not_found' }
  | { result: 'self' }
  | { result: 'already_friends' }
  | { result: 'already_requested' }
  | { result: 'limit_reached' }
  | { result: 'sent'; outgoing: FriendRequestView; incoming: FriendRequestView }
  | { result: 'accepted'; self: SubjectView; other: SubjectView };

export type AcceptOutcome = { result: 'not_found' } | { result: 'limit_reached' } | { result: 'ok'; self: SubjectView; other: SubjectView };

export interface Card {
  pid: string;
  handle: Handle;
  avatarColor: string;
  avatar?: string;
}

export interface PresenceRow {
  status: string;
  watching: string | null;
  updated_at: number;
}

interface ViewRow {
  pid: string;
  handle_name: string;
  handle_tag: string;
  avatar_color: string;
  avatar: string | null;
  custom_status: string | null;
  status: string | null;
  watching: string | null;
  updated_at: number | null;
}

const VIEW_COLUMNS = `p.pid, p.handle_name, p.handle_tag, p.avatar_color, p.avatar, p.custom_status, pr.status, pr.watching, pr.updated_at`;

interface ProfileRow {
  id: string;
  handle_name: string | null;
  handle_tag: string | null;
  avatar_color: string;
  avatar: string | null;
  bio: string | null;
  custom_status: string | null;
  banner: string | null;
  favorites: string | null;
  tag_changed_at: number | null;
}

export interface HomeTitleRef {
  type: 'movie' | 'series';
  tmdbId: number;
}

type FriendGate = 'ok' | 'hidden' | 'unknown';

type GateNeed = { history?: boolean; activity?: boolean; feed?: boolean; volunteer?: boolean };

const HOME_WINDOW_MS = 30 * 24 * 3_600_000;

const HOME_PROGRESS_FILTER = 'pg.manual = 0 AND NOT (pg.finished = 1 AND pg.duration_sec = 0)';

interface HomeProgressRow {
  type: 'movie' | 'series';
  tmdb_id: number;
  season: number;
  episode: number;
  position_sec: number;
  duration_sec: number;
  updated_at: string;
  finished: number;
  title?: string | null;
  poster?: string | null;
}

function homeFriendOf(view: FriendView): HomeFriend {
  const friend: HomeFriend = {
    pid: view.pid,
    handle: { name: view.handle.name, tag: view.handle.tag, full: view.handle.full },
    avatarColor: view.avatarColor,
  };
  if (view.avatar !== undefined) friend.avatar = view.avatar;
  if (view.nickname !== undefined) friend.nickname = view.nickname;
  return friend;
}

function isoMs(raw: string): number {
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : 0;
}

function homeMediaOf(row: HomeProgressRow): HomeMedia {
  const media: HomeMedia = { type: row.type, tmdbId: Number(row.tmdb_id) };
  if (row.title !== undefined && row.title !== null) media.title = row.title;
  if (row.poster !== undefined && row.poster !== null && row.poster !== '') media.poster = row.poster;
  if (row.type === 'series') {
    media.season = Number(row.season);
    media.episode = Number(row.episode);
  }
  return media;
}

interface RecommendationRow {
  pid: string;
  type: MediaKind;
  tmdb_id: number;
  title: string;
  poster: string | null;
  word: string;
  created_at: number;
}

const RECOMMENDATION_NEED: GateNeed = { feed: true, volunteer: true };

function recommendationMediaOf(row: RecommendationRow): HomeMedia {
  const media: HomeMedia = { type: row.type, tmdbId: Number(row.tmdb_id), title: row.title };
  if (row.poster !== null && row.poster !== '') media.poster = row.poster;
  return media;
}

const FRIENDS_OF_SQL = `SELECT CASE WHEN f.low_pid = ? THEN f.high_pid ELSE f.low_pid END AS other FROM profile_friendships f WHERE f.status = 'accepted' AND (f.low_pid = ? OR f.high_pid = ?)`;

function parseStoredJson<T>(raw: string | null | undefined): T | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

export function activeCustomStatus(raw: string | null | undefined, now: number): CustomStatus | undefined {
  const status = parseStoredJson<CustomStatus>(raw);
  if (status === undefined || status === null || typeof status !== 'object') return undefined;
  if (status.expiresAt !== undefined && status.expiresAt <= now) return undefined;
  return status;
}

export function handleOf(name: string, tag: string): Handle {
  return { name, tag, full: `${name}#${tag}` };
}

function seenStatusOf(row: PresenceRow | undefined, now: number): SeenStatus {
  if (row === undefined || row.updated_at <= 0 || now - row.updated_at > PRESENCE_TTL_MS) return 'offline';
  if (row.status === 'invisible') return 'offline';
  return row.status as SeenStatus;
}

export function normalizeWatching(input: WatchingView): WatchingView {
  const series = input.type === 'series';
  const out: WatchingView = {
    type: input.type,
    tmdbId: input.tmdbId,
    title: input.title,
    ...(input.pos === undefined ? {} : { pos: input.pos }),
    paused: input.paused,
    ...(input.at === undefined ? {} : { at: input.at }),
  };
  if (input.imdbId !== undefined) out.imdbId = input.imdbId;
  if (input.poster !== undefined) out.poster = input.poster;
  if (series && input.season !== undefined) out.season = input.season;
  if (series && input.episode !== undefined) out.episode = input.episode;
  if (input.duration !== undefined) out.duration = input.duration;
  if (input.movedAt !== undefined) out.movedAt = input.movedAt;
  return out;
}

function parseStoredWatching(raw: string | null | undefined): Watching | undefined {
  if (raw === null || raw === undefined) return undefined;
  try {
    return JSON.parse(raw) as Watching;
  } catch {
    return undefined;
  }
}

function movedAtOf(prev: Watching | undefined, next: WatchingView, now: number): number {
  if (prev === undefined) return now;
  const sameMedia = prev.type === next.type && prev.tmdbId === next.tmdbId && prev.season === next.season && prev.episode === next.episode;
  const advanced = !sameMedia || prev.pos !== next.pos || (prev.paused && !next.paused);
  return advanced ? now : (prev.movedAt ?? now);
}

function watchingIdle(w: Watching | undefined, updatedAt: number, at: number): boolean {
  return w !== undefined && at - (w.movedAt ?? updatedAt) > WATCHING_IDLE_MS;
}

function visibleWatching(row: PresenceRow | undefined, at: number): string | null {
  if (row?.watching === null || row?.watching === undefined) return null;
  return watchingIdle(parseStoredWatching(row.watching), row.updated_at, at) ? null : row.watching;
}

interface RelationRow {
  favorite: number;
  nickname: string | null;
  muted: number;
  hide_activity: number;
}

function parseStoredPrefs(raw: string): Partial<SocialPrefs> | undefined {
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Partial<SocialPrefs>) : undefined;
  } catch {
    return undefined;
  }
}

function prefsFrom(input: Partial<SocialPrefs> | undefined): SocialPrefs {
  const notify = { ...DEFAULT_SOCIAL_PREFS.notify, ...input?.notify };
  return { ...DEFAULT_SOCIAL_PREFS, ...input, notify };
}

function viewOf(row: ViewRow, now: number): SubjectView {
  const presence: PresenceRow | undefined =
    row.status === null ? undefined : { status: row.status, watching: row.watching, updated_at: Number(row.updated_at ?? 0) };
  const seen = seenStatusOf(presence, now);
  const view: SubjectView = { pid: row.pid, handle: handleOf(row.handle_name, row.handle_tag), avatarColor: row.avatar_color, status: seen };
  if (row.avatar !== null && row.avatar !== '') view.avatar = row.avatar;
  const customStatus = activeCustomStatus(row.custom_status, now);
  if (customStatus !== undefined) view.customStatus = customStatus;
  if (seen !== 'offline') {
    const watching = parseStoredWatching(visibleWatching(presence, now));
    if (watching !== undefined) view.watching = watching;
  }
  if (presence !== undefined && presence.status !== 'invisible' && presence.updated_at > 0) view.lastSeen = presence.updated_at;
  return view;
}

function pairOf(a: string, b: string): { low: string; high: string } {
  return a < b ? { low: a, high: b } : { low: b, high: a };
}

const MESSAGES_PER_MINUTE = 30;
const NOTES_PER_MINUTE = 20;
const WRITE_WINDOW_MS = 60_000;
export const MAX_MESSAGE_PAGE = 50;
const MAX_NOTES_PER_MEDIA = 500;
const MAX_RECOMMENDATIONS = 500;
const MAX_GROUP_MEMBERS = 20;
const GROUPS_PER_HOUR = 10;
const REACTIONS_PER_MINUTE = 60;
const MAX_EMOJIS_PER_MESSAGE = 6;
const JOIN_REQUESTS_PER_WINDOW = 5;
const JOIN_WINDOW_MS = 10 * 60_000;
const JOIN_NOTIFY_GAP_MS = 60_000;
const REPORTS_PER_DAY = 10;
const DAY_MS = 24 * 60 * 60_000;
const HOUR_MS = 60 * 60_000;

export interface MediaRef {
  type: 'movie' | 'series';
  tmdbId: number;
  season?: number;
  episode?: number;
}

interface MessageContext extends MediaRef {
  pos?: number;
}

export type MessageKind = 'text' | 'title' | 'moment' | 'party' | 'poll';

interface TitleRef {
  type: 'movie' | 'series';
  tmdbId: number;
  title: string;
  poster?: string;
  year?: number;
  rating?: number;
}

interface MomentRef {
  type: 'movie' | 'series';
  tmdbId: number;
  season?: number;
  episode?: number;
  title: string;
  pos: number;
  end?: number;
  still?: string;
}

interface PartyRef {
  partyId: string;
  title: string;
}

export interface ReactionView {
  emoji: string;
  count: number;
  mine: boolean;
}

interface PollOptionView {
  id: string;
  label: string;
  votes: number;
  mine: boolean;
}

export interface PollView {
  id: string;
  question: string;
  options: PollOptionView[];
  closed: boolean;
}

export interface MessageView {
  id: string;
  conv: string;
  from: string;
  to?: string;
  kind: MessageKind;
  body: string;
  context?: MessageContext;
  title?: TitleRef;
  moment?: MomentRef;
  party?: PartyRef;
  poll?: PollView;
  reactions: ReactionView[];
  replyTo?: string;
  createdAt: number;
  readAt?: number;
}

interface GroupView {
  id: string;
  name: string;
  ownerPid: string;
  members: FriendView[];
}

interface ConversationBase {
  conv: string;
  last?: MessageView;
  unread: number;
}

interface DirectConversationView extends ConversationBase {
  pid: string;
  handle: Handle;
  avatarColor: string;
}

export interface GroupConversationView extends ConversationBase {
  group: GroupView;
}

export type ConversationView = DirectConversationView | GroupConversationView;

export type ConvScope = { kind: 'dm'; peer: string } | { kind: 'group'; id: string };

export type ConvError = 'self' | 'unknown' | 'not_friend';
type ConvAccess = 'ok' | ConvError;

export function convKey(scope: ConvScope): string {
  return scope.kind === 'dm' ? `dm:${scope.peer}` : `g:${scope.id}`;
}

function recipientScope(sender: string, scope: ConvScope): ConvScope {
  return scope.kind === 'dm' ? { kind: 'dm', peer: sender } : scope;
}

export interface NewMessage {
  kind: MessageKind;
  body: string;
  context?: MessageContext;
  title?: TitleRef;
  moment?: MomentRef;
  party?: PartyRef;
  poll?: { question: string; options: string[] };
  replyTo?: string;
}

export interface Notice<T> {
  pid: string;
  conv: string;
  payload: T;
}

export type MessagesOutcome = { result: ConvError } | { result: 'ok'; messages: MessageView[] };
export type SendOutcome =
  | { result: ConvError | 'reply_unknown' | 'not_allowed' }
  | { result: 'limit_reached'; retryAfterSec: number }
  | { result: 'sent'; message: MessageView; notices: Notice<MessageView>[] };
export type ShareConvOutcome =
  | { result: ConvError | 'not_allowed'; scope: ConvScope }
  | { result: 'limit_reached'; retryAfterSec: number }
  | { result: 'sent'; sent: { message: MessageView; notices: Notice<MessageView>[] }[] };
export type ReadOutcome = { result: ConvError } | { result: 'ok'; count: number; at: number; peer?: string };
export type ReactionOutcome =
  | { result: ConvError | 'message_not_found' | 'not_allowed' | 'too_many_emojis' }
  | { result: 'rate_limited'; retryAfterSec: number }
  | { result: 'ok'; reactions: ReactionView[]; notices: Notice<ReactionView[]>[] };
export type VoteOutcome =
  | { result: ConvError | 'poll_not_found' | 'option_unknown' | 'poll_closed' | 'already_voted' }
  | { result: 'ok'; poll: PollView; notices: Notice<PollView>[] };
export type TypingOutcome = { result: ConvError | 'not_allowed' } | { result: 'ok'; notices: Notice<null>[] };
export type CreateGroupOutcome =
  | { result: 'self' | 'not_friend' }
  | { result: 'not_allowed'; refused: string[] }
  | { result: 'rate_limited'; retryAfterSec: number }
  | { result: 'ok'; conversation: GroupConversationView };
export type UpdateGroupOutcome =
  | { result: 'self' | 'not_friend' | 'unknown' | 'full' | 'owner_only' }
  | { result: 'not_allowed'; refused: string[] }
  | { result: 'ok'; conversation: GroupConversationView };

export type AddNoteOutcome =
  | { result: 'unknown' }
  | { result: 'limit_reached'; retryAfterSec: number }
  | { result: 'ok'; note: NoteView; audience: string[]; activity?: ActivityItem };

export type UpdateNoteOutcome =
  | { result: 'not_found' }
  | { result: 'ok'; note: NoteView; media: MediaRef; audience: string[] };

export interface MissedSummary {
  messages: number;
  byFriend: Array<{ pid: string; handle: Handle; count: number }>;
  notes: NoteView[];
}

export interface NoteView {
  id: string;
  author: { pid: string; handle: Handle; avatarColor: string; avatar?: string };
  pos: number;
  kind: 'text' | 'emoji';
  body: string;
  createdAt: number;
}

interface FriendNoteView extends NoteView {
  media: MediaRef;
  hidden?: true;
}

export type FriendNotesOutcome = { result: 'unknown' } | { result: 'hidden' } | { result: 'ok'; notes: FriendNoteView[] };

export function normalizeMedia(input: MediaRef): MediaRef {
  const out: MediaRef = { type: input.type, tmdbId: input.tmdbId };
  if (input.type === 'series') {
    if (input.season !== undefined) out.season = input.season;
    if (input.episode !== undefined) out.episode = input.episode;
  }
  return out;
}

function mediaKey(media: MediaRef): { type: 'movie' | 'series'; tmdbId: number; season: number; episode: number } {
  const series = media.type === 'series';
  return { type: media.type, tmdbId: media.tmdbId, season: series ? (media.season ?? 0) : 0, episode: series ? (media.episode ?? 0) : 0 };
}

function contextOf(input: MessageContext): MessageContext {
  const out: MessageContext = normalizeMedia(input);
  if (input.pos !== undefined) out.pos = input.pos;
  return out;
}

function payloadOf(input: NewMessage): string | null {
  if (input.kind === 'title' && input.title !== undefined) return JSON.stringify(input.title);
  if (input.kind === 'moment' && input.moment !== undefined) {
    const moment: MomentRef = { ...input.moment };
    if (moment.type === 'movie') {
      delete moment.season;
      delete moment.episode;
    }
    return JSON.stringify(moment);
  }
  if (input.kind === 'party' && input.party !== undefined) return JSON.stringify(input.party);
  return null;
}

interface MessageRow {
  id: string;
  from_pid: string;
  to_pid: string | null;
  group_id: string | null;
  kind: MessageKind;
  body: string;
  context: string | null;
  payload: string | null;
  reply_to: string | null;
  created_at: number;
  read_at: number | null;
}

const MESSAGE_COLUMNS = 'id, from_pid, to_pid, group_id, kind, body, context, payload, reply_to, created_at, read_at';

const SENT_MESSAGES_SQL = 'SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM messages WHERE from_pid = ? AND created_at > ?';
const SENT_NOTES_SQL = 'SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM note_creations WHERE author_pid = ? AND created_at > ?';

const NOT_BLOCKED_AUTHOR_SQL =
  'NOT EXISTS (SELECT 1 FROM blocks bk WHERE (bk.blocker_pid = ? AND bk.blocked_pid = m.from_pid) OR (bk.blocker_pid = m.from_pid AND bk.blocked_pid = ?))';

function scopeSql(scope: ConvScope, viewer: string): { sql: string; params: string[] } {
  if (scope.kind === 'group') return { sql: `m.group_id = ? AND ${NOT_BLOCKED_AUTHOR_SQL}`, params: [scope.id, viewer, viewer] };
  return {
    sql: '((m.from_pid = ? AND m.to_pid = ?) OR (m.from_pid = ? AND m.to_pid = ?))',
    params: [viewer, scope.peer, scope.peer, viewer],
  };
}

function marks(values: readonly string[]): string {
  return values.map(() => '?').join(', ');
}

function parseJson<T>(raw: string | null): T | undefined {
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

function strangerView(row: ViewRow): FriendView {
  const view: FriendView = {
    pid: row.pid,
    handle: handleOf(row.handle_name, row.handle_tag),
    avatarColor: row.avatar_color,
    status: 'offline',
    household: false,
    favorite: false,
    muted: false,
  };
  if (row.avatar !== null && row.avatar !== '') view.avatar = row.avatar;
  return view;
}

function toMessageView(viewer: string, row: MessageRow, reactions: ReactionView[], poll: PollView | undefined): MessageView {
  const conv = row.group_id !== null ? `g:${row.group_id}` : `dm:${row.from_pid === viewer ? String(row.to_pid) : row.from_pid}`;
  const view: MessageView = { id: row.id, conv, from: row.from_pid, kind: row.kind, body: row.body, reactions, createdAt: Number(row.created_at) };
  if (row.to_pid !== null) view.to = row.to_pid;
  const context = parseJson<MessageContext>(row.context);
  if (context !== undefined) view.context = context;
  if (row.kind === 'title') {
    const title = parseJson<TitleRef>(row.payload);
    if (title !== undefined) view.title = title;
  } else if (row.kind === 'moment') {
    const moment = parseJson<MomentRef>(row.payload);
    if (moment !== undefined) view.moment = moment;
  } else if (row.kind === 'party') {
    const party = parseJson<PartyRef>(row.payload);
    if (party !== undefined) view.party = party;
  } else if (row.kind === 'poll' && poll !== undefined) {
    view.poll = poll;
  }
  if (row.reply_to !== null) view.replyTo = row.reply_to;
  if (row.read_at !== null) view.readAt = Number(row.read_at);
  return view;
}

interface NoteRow {
  id: string;
  pos: number;
  kind: 'text' | 'emoji';
  body: string;
  created_at: number;
  pid: string;
  handle_name: string;
  handle_tag: string;
  avatar_color: string;
  avatar: string | null;
}

function noteOf(row: NoteRow): NoteView {
  const author: NoteView['author'] = { pid: row.pid, handle: handleOf(row.handle_name, row.handle_tag), avatarColor: row.avatar_color };
  if (row.avatar !== null && row.avatar !== '') author.avatar = row.avatar;
  return {
    id: row.id,
    author,
    pos: Number(row.pos),
    kind: row.kind,
    body: row.body,
    createdAt: Number(row.created_at),
  };
}

interface NoteKeyRow {
  type: 'movie' | 'series';
  tmdb_id: number;
  season: number;
  episode: number;
}

function mediaOfNote(row: NoteKeyRow): MediaRef {
  const media: MediaRef = { type: row.type, tmdbId: Number(row.tmdb_id) };
  if (row.type === 'series') {
    if (Number(row.season) !== 0) media.season = Number(row.season);
    if (Number(row.episode) !== 0) media.episode = Number(row.episode);
  }
  return media;
}

interface FriendNoteRow extends NoteRow, NoteKeyRow {}

interface SeenRow {
  n: number;
  finished: number | null;
  position: number | null;
}

interface ActivityRow {
  id: string;
  pid: string;
  kind: ActivityKind;
  type: 'movie' | 'series';
  tmdb_id: number;
  season: number | null;
  episode: number | null;
  title: string;
  poster: string | null;
  rating: number | null;
  at: number;
  handle_name: string;
  handle_tag: string;
  avatar_color: string;
  avatar?: string | null;
}

const ACTIVITY_COLUMNS =
  'a.id, a.pid, a.kind, a.type, a.tmdb_id, a.season, a.episode, a.title, a.poster, a.rating, a.at, p.handle_name, p.handle_tag, p.avatar_color, p.avatar';

function activityOf(row: ActivityRow): ActivityItem {
  const media: ActivityItem['media'] = { type: row.type, tmdbId: Number(row.tmdb_id), title: row.title };
  if (row.poster !== null && row.poster !== '') media.poster = row.poster;
  if (row.type === 'series' && row.season !== null) media.season = Number(row.season);
  if (row.type === 'series' && row.episode !== null) media.episode = Number(row.episode);
  const item: ActivityItem = {
    id: row.id,
    pid: row.pid,
    handle: handleOf(row.handle_name, row.handle_tag),
    avatarColor: row.avatar_color,
    kind: row.kind,
    media,
    at: Number(row.at),
  };
  if (row.avatar !== undefined && row.avatar !== null && row.avatar !== '') item.avatar = row.avatar;
  if (row.rating !== null) item.rating = Number(row.rating);
  return item;
}

export class SocialV2Store {
  constructor(private readonly db: SqlDb) {}

  identityOf(accountId: string, profileId: string): { pid: string | null; handle: Handle | null; isKid: boolean } | undefined {
    const row = this.db
      .prepare('SELECT pid, handle_name, handle_tag, is_kid FROM profiles WHERE id = ? AND account_id = ?')
      .get(profileId, accountId) as { pid: string | null; handle_name: string | null; handle_tag: string | null; is_kid: number } | undefined;
    if (row === undefined) return undefined;
    const handle = row.pid !== null && row.handle_name !== null && row.handle_tag !== null ? handleOf(row.handle_name, row.handle_tag) : null;
    return { pid: row.pid, handle, isKid: Number(row.is_kid) === 1 };
  }

  card(pid: string): Card | undefined {
    const row = this.db
      .prepare('SELECT pid, handle_name, handle_tag, avatar_color, avatar FROM profiles WHERE pid = ? AND is_kid = 0')
      .get(pid) as { pid: string | null; handle_name: string | null; handle_tag: string | null; avatar_color: string; avatar: string | null } | undefined;
    if (row === undefined || row.pid === null || row.handle_name === null || row.handle_tag === null) return undefined;
    const card: Card = { pid: row.pid, handle: handleOf(row.handle_name, row.handle_tag), avatarColor: row.avatar_color };
    if (row.avatar !== null && row.avatar !== '') card.avatar = row.avatar;
    return card;
  }

  statusOf(pid: string): SocialStatus {
    const row = this.presenceRow(pid);
    return row === undefined ? 'online' : (row.status as SocialStatus);
  }

  subjectView(pid: string, now: number): SubjectView | undefined {
    const row = this.db
      .prepare(`SELECT ${VIEW_COLUMNS} FROM profiles p LEFT JOIN profile_presence pr ON pr.profile_pid = p.pid WHERE p.pid = ? AND p.is_kid = 0`)
      .get(pid) as unknown as ViewRow | undefined;
    return row === undefined || row.handle_name === null ? undefined : viewOf(row, now);
  }

  profileOf(pid: string, now: number): SocialProfileView | undefined {
    return this.buildProfile(pid, pid, now, false);
  }

  friendProfileOf(viewerPid: string, targetPid: string, now: number): SocialProfileView | undefined {
    const relation = this.relationOf(viewerPid, targetPid);
    if (relation === undefined) return undefined;
    return this.buildProfile(targetPid, viewerPid, now, relation === 'household');
  }

  updateSocialProfile(pid: string, patch: ProfilePatch, now: number = Date.now()): ActivityItem[] | undefined {
    return this.db.transaction((): ActivityItem[] | undefined => {
      const row = this.db.prepare('SELECT id, account_id, favorites FROM profiles WHERE pid = ? AND is_kid = 0').get(pid) as
        | { id: string; account_id: string; favorites: string | null }
        | undefined;
      if (row === undefined) return undefined;
      if (patch.name !== undefined) {
        this.db.prepare('UPDATE profiles SET name = ? WHERE id = ?').run(patch.name, row.id);
        syncProfileIdentity(this.db, row.account_id, row.id, patch.name, false);
      }
      if (patch.avatarColor !== undefined) this.db.prepare('UPDATE profiles SET avatar_color = ? WHERE id = ?').run(patch.avatarColor, row.id);
      if (patch.bio !== undefined) this.db.prepare('UPDATE profiles SET bio = ? WHERE id = ?').run(patch.bio, row.id);
      if (patch.customStatus !== undefined) {
        this.db
          .prepare('UPDATE profiles SET custom_status = ? WHERE id = ?')
          .run(patch.customStatus === null ? null : JSON.stringify(patch.customStatus), row.id);
      }
      if (patch.banner !== undefined) {
        this.db.prepare('UPDATE profiles SET banner = ? WHERE id = ?').run(patch.banner === null ? null : JSON.stringify(patch.banner), row.id);
      }
      const activity: ActivityItem[] = [];
      if (patch.favorites !== undefined) {
        this.db.prepare('UPDATE profiles SET favorites = ? WHERE id = ?').run(JSON.stringify(patch.favorites), row.id);
        const before = new Set((parseStoredJson<FavoriteView[]>(row.favorites) ?? []).map((favorite) => `${favorite.type}|${favorite.tmdbId}`));
        for (const favorite of patch.favorites) {
          if (before.has(`${favorite.type}|${favorite.tmdbId}`)) continue;
          const options: ActivityOptions = { title: favorite.title };
          if (favorite.poster !== undefined) options.poster = favorite.poster;
          const item = this.insertActivity(pid, 'favorited', { type: favorite.type, tmdbId: favorite.tmdbId }, options, now);
          if (item !== undefined) activity.push(item);
        }
      }
      return activity;
    });
  }

  changeTag(pid: string, now: number): TagOutcome {
    return this.db.transaction((): TagOutcome => {
      const row = this.db.prepare('SELECT id, handle_key, handle_tag, tag_changed_at FROM profiles WHERE pid = ? AND is_kid = 0').get(pid) as
        | { id: string; handle_key: string | null; handle_tag: string | null; tag_changed_at: number | null }
        | undefined;
      if (row === undefined || row.handle_key === null || row.handle_tag === null) return { result: 'unknown' };
      if (row.tag_changed_at !== null) {
        const waitMs = Number(row.tag_changed_at) + TAG_COOLDOWN_MS - now;
        if (waitMs > 0) return { result: 'cooldown', retryAfterSec: Math.ceil(waitMs / 1000) };
      }
      const tag = drawNewHandleTag(this.db, row.id, row.handle_key, row.handle_tag);
      this.db.prepare('UPDATE profiles SET handle_tag = ?, tag_changed_at = ? WHERE id = ?').run(tag, now, row.id);
      return { result: 'ok', tag };
    });
  }

  private buildProfile(pid: string, viewerPid: string, now: number, household: boolean): SocialProfileView | undefined {
    const row = this.db
      .prepare(
        `SELECT id, handle_name, handle_tag, avatar_color, avatar, bio, custom_status, banner, favorites, tag_changed_at
           FROM profiles WHERE pid = ? AND is_kid = 0`,
      )
      .get(pid) as unknown as ProfileRow | undefined;
    if (row === undefined || row.handle_name === null || row.handle_tag === null) return undefined;
    const view: SocialProfileView = {
      pid,
      handle: handleOf(row.handle_name, row.handle_tag),
      avatarColor: row.avatar_color,
      favorites: parseStoredJson<FavoriteView[]>(row.favorites) ?? [],
      stats: this.statsOf(row.id, pid),
    };
    if (pid !== viewerPid && !household && !this.prefsOf(pid).historyVisible) {
      view.stats = { friends: view.stats.friends };
    }
    if (row.avatar !== null && row.avatar !== '') view.avatar = row.avatar;
    if (row.bio !== null && row.bio !== '') view.bio = row.bio;
    const customStatus = activeCustomStatus(row.custom_status, now);
    if (customStatus !== undefined) view.customStatus = customStatus;
    const banner = parseStoredJson<BannerView>(row.banner);
    if (banner) view.banner = banner;
    if (pid === viewerPid) {
      const changeableAt = row.tag_changed_at === null ? undefined : Number(row.tag_changed_at) + TAG_COOLDOWN_MS;
      if (changeableAt !== undefined && changeableAt > now) view.tagChangeableAt = changeableAt;
      return view;
    }
    const { low, high } = pairOf(viewerPid, pid);
    const friendship = this.db
      .prepare("SELECT accepted_at FROM profile_friendships WHERE low_pid = ? AND high_pid = ? AND status = 'accepted'")
      .get(low, high) as { accepted_at: number | null } | undefined;
    if (friendship !== undefined && friendship.accepted_at !== null) view.friendSince = Number(friendship.accepted_at);
    view.commonTitles = this.commonTitlesOf(viewerPid, pid, household);
    view.mutualFriends = this.mutualFriendsOf(viewerPid, pid);
    return view;
  }

  private statsOf(profileId: string, pid: string): ProfileStats {
    const watched = this.db
      .prepare(
        'SELECT COALESCE(SUM(CASE WHEN finished = 1 AND duration_sec > 0 THEN duration_sec ELSE position_sec END), 0) AS sec FROM progress WHERE profile_id = ?',
      )
      .get(profileId) as { sec: number } | undefined;
    const notes = this.db.prepare('SELECT COUNT(*) AS n FROM notes WHERE author_pid = ?').get(pid) as { n: number } | undefined;
    return {
      hoursWatched: Math.round((Number(watched?.sec ?? 0) / 3600) * 10) / 10,
      notes: Number(notes?.n ?? 0),
      friends: this.countFriends(pid),
    };
  }

  private commonTitlesOf(viewerPid: string, targetPid: string, household: boolean): number {
    const visibility = household ? '' : "AND them.visibility = 'friends'";
    const row = this.db
      .prepare(
        `SELECT COUNT(DISTINCT me.type || ':' || me.title_ref) AS n
           FROM library_items me
           JOIN profiles mp ON mp.id = me.profile_id
           JOIN library_items them ON them.type = me.type AND them.title_ref = me.title_ref AND them.removed = 0 ${visibility}
           JOIN profiles tp ON tp.id = them.profile_id
          WHERE mp.pid = ? AND me.removed = 0 AND tp.pid = ? AND tp.is_kid = 0`,
      )
      .get(viewerPid, targetPid) as { n: number } | undefined;
    return Number(row?.n ?? 0);
  }

  private mutualFriendsOf(viewerPid: string, targetPid: string): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS n FROM (${FRIENDS_OF_SQL}) a WHERE a.other IN (${FRIENDS_OF_SQL})`)
      .get(viewerPid, viewerPid, viewerPid, targetPid, targetPid, targetPid) as { n: number } | undefined;
    return Number(row?.n ?? 0);
  }

  setStatus(pid: string, status: SocialStatus, now: number): PresenceChange | undefined {
    return this.db.transaction(() => {
      const before = this.presenceRow(pid);
      if (before === undefined) {
        this.db.prepare('INSERT INTO profile_presence (profile_pid, status, watching, updated_at) VALUES (?, ?, NULL, 0)').run(pid, status);
      } else {
        this.db.prepare('UPDATE profile_presence SET status = ? WHERE profile_pid = ?').run(status, pid);
      }
      return this.changeSince(pid, before, now);
    });
  }

  heartbeat(pid: string, watching: Watching | null, now: number): PresenceChange | undefined {
    return this.db.transaction(() => {
      const before = this.presenceRow(pid);
      const stored =
        watching === null
          ? null
          : JSON.stringify(normalizeWatching({ ...watching, movedAt: movedAtOf(parseStoredWatching(before?.watching), watching, now) }));
      this.db
        .prepare(
          `INSERT INTO profile_presence (profile_pid, status, watching, updated_at) VALUES (?, 'online', ?, ?)
           ON CONFLICT(profile_pid) DO UPDATE SET watching = excluded.watching, updated_at = excluded.updated_at`,
        )
        .run(pid, stored, now);
      return this.changeSince(pid, before, now);
    });
  }

  clearPresence(pid: string, now: number): PresenceChange | undefined {
    return this.db.transaction(() => {
      const before = this.presenceRow(pid);
      if (before === undefined) return undefined;
      this.db.prepare('UPDATE profile_presence SET watching = NULL, updated_at = 0 WHERE profile_pid = ?').run(pid);
      return this.changeSince(pid, before, now);
    });
  }

  private presenceRow(pid: string): PresenceRow | undefined {
    const row = this.db.prepare('SELECT status, watching, updated_at FROM profile_presence WHERE profile_pid = ?').get(pid) as
      | { status: string; watching: string | null; updated_at: number }
      | undefined;
    return row === undefined ? undefined : { status: row.status, watching: row.watching, updated_at: Number(row.updated_at) };
  }

  private changeSince(pid: string, before: PresenceRow | undefined, now: number): PresenceChange | undefined {
    const after = this.presenceRow(pid);
    const seenChanged = seenStatusOf(before, now) !== seenStatusOf(after, now);
    const watchingChanged = visibleWatching(before, before?.updated_at ?? 0) !== visibleWatching(after, now);
    if (!seenChanged && !watchingChanged) return undefined;
    const row = this.viewRow(pid);
    if (row === undefined || row.handle_name === null) return undefined;
    const { friends, household } = this.audience(pid);
    const groups = new Map<string, PresenceDelivery>();
    const addFor = (recipient: string, isHousehold: boolean): void => {
      const friend = this.presentView(recipient, row, isHousehold, now);
      const key = JSON.stringify(friend);
      const group = groups.get(key);
      if (group === undefined) groups.set(key, { pids: [recipient], friend });
      else group.pids.push(recipient);
    };
    for (const recipient of friends) addFor(recipient, false);
    for (const recipient of household) addFor(recipient, true);
    return { deliveries: [...groups.values()] };
  }

  private viewRow(pid: string): ViewRow | undefined {
    return this.db
      .prepare(`SELECT ${VIEW_COLUMNS} FROM profiles p LEFT JOIN profile_presence pr ON pr.profile_pid = p.pid WHERE p.pid = ? AND p.is_kid = 0`)
      .get(pid) as unknown as ViewRow | undefined;
  }

  private presentView(viewerPid: string, row: ViewRow, household: boolean, now: number): FriendView {
    const view = viewOf(row, now);
    if (household) return { ...view, household: true, favorite: false, muted: false };
    const prefs = this.prefsOf(row.pid);
    const relation = this.relationRow(viewerPid, row.pid);
    const out: FriendView = {
      ...view,
      household: false,
      favorite: relation !== undefined && Number(relation.favorite) === 1,
      muted: relation !== undefined && Number(relation.muted) === 1,
    };
    if (relation?.nickname) out.nickname = relation.nickname;
    if (relation !== undefined && Number(relation.hide_activity) === 1) out.hideActivity = true;
    if (!this.activityVisibleTo(row.pid, viewerPid)) {
      delete out.watching;
      delete out.lastSeen;
    } else if (out.watching !== undefined && prefs.watchWith === 'never') {
      const shared = { ...out.watching };
      delete shared.pos;
      delete shared.at;
      out.watching = shared;
    }
    return out;
  }

  friendViewOf(viewerPid: string, subjectPid: string, now: number): FriendView | undefined {
    const relation = this.relationOf(viewerPid, subjectPid);
    if (relation === undefined) return undefined;
    const row = this.viewRow(subjectPid);
    return row === undefined || row.handle_name === null ? undefined : this.presentView(viewerPid, row, relation === 'household', now);
  }

  prefsOf(pid: string): SocialPrefs {
    const row = this.db.prepare('SELECT prefs FROM social_prefs WHERE profile_pid = ?').get(pid) as { prefs: string } | undefined;
    return prefsFrom(row === undefined ? undefined : parseStoredPrefs(row.prefs));
  }

  updatePrefs(pid: string, patch: SocialPrefsPatch): SocialPrefs {
    return this.db.transaction((): SocialPrefs => {
      const current = this.prefsOf(pid);
      const next = prefsFrom({ ...current, ...patch, notify: { ...current.notify, ...patch.notify } });
      this.db
        .prepare('INSERT INTO social_prefs (profile_pid, prefs) VALUES (?, ?) ON CONFLICT(profile_pid) DO UPDATE SET prefs = excluded.prefs')
        .run(pid, JSON.stringify(next));
      return next;
    });
  }

  private relationRow(ownerPid: string, targetPid: string): RelationRow | undefined {
    return this.db
      .prepare('SELECT favorite, nickname, muted, hide_activity FROM profile_relations WHERE owner_pid = ? AND target_pid = ?')
      .get(ownerPid, targetPid) as RelationRow | undefined;
  }

  private activityVisibleTo(posterPid: string, viewerPid: string): boolean {
    const visibility = this.prefsOf(posterPid).activityVisibility;
    if (visibility === 'nobody') return false;
    if (visibility === 'favorites' && !this.isFavoriteOf(posterPid, viewerPid)) return false;
    return true;
  }

  activityLiveAudience(item: ActivityItem): string[] {
    if (item.kind !== 'started') return [];
    const friends = this.db.prepare(FRIENDS_OF_SQL).all(item.pid, item.pid, item.pid) as unknown as { other: string }[];
    const audience: string[] = [];
    for (const { other } of friends) {
      if (this.isBlockedEither(item.pid, other)) continue;
      const relation = this.relationRow(other, item.pid);
      if (relation === undefined || Number(relation.favorite) !== 1 || Number(relation.muted) === 1) continue;
      if (Number(relation.hide_activity) === 1) continue;
      if (!this.prefsOf(other).notify.friendStarts) continue;
      if (this.activityVisibleTo(item.pid, other)) audience.push(other);
    }
    return audience;
  }

  private isFavoriteOf(ownerPid: string, targetPid: string): boolean {
    const row = this.relationRow(ownerPid, targetPid);
    return row !== undefined && Number(row.favorite) === 1;
  }

  updateRelation(ownerPid: string, targetPid: string, patch: RelationPatch, now: number): FriendView | undefined {
    return this.db.transaction((): FriendView | undefined => {
      const { low, high } = pairOf(ownerPid, targetPid);
      const friendship = this.db.prepare("SELECT 1 AS x FROM profile_friendships WHERE low_pid = ? AND high_pid = ? AND status = 'accepted'").get(low, high);
      if (friendship === undefined || this.isBlockedEither(ownerPid, targetPid)) return undefined;
      const current = this.relationRow(ownerPid, targetPid);
      const favorite = patch.favorite ?? (current !== undefined && Number(current.favorite) === 1);
      const muted = patch.muted ?? (current !== undefined && Number(current.muted) === 1);
      const hideActivity = patch.hideActivity ?? (current !== undefined && Number(current.hide_activity) === 1);
      const nickname = patch.nickname === undefined ? (current?.nickname ?? null) : patch.nickname;
      this.db
        .prepare(
          `INSERT INTO profile_relations (owner_pid, target_pid, favorite, nickname, muted, hide_activity) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(owner_pid, target_pid) DO UPDATE SET favorite = excluded.favorite, nickname = excluded.nickname,
             muted = excluded.muted, hide_activity = excluded.hide_activity`,
        )
        .run(ownerPid, targetPid, favorite ? 1 : 0, nickname, muted ? 1 : 0, hideActivity ? 1 : 0);
      return this.friendViewOf(ownerPid, targetPid, now);
    });
  }

  private acceptsMessagesFrom(recipientPid: string, senderPid: string): boolean {
    if (this.relationOf(senderPid, recipientPid) === 'household') return true;
    const { messagesFrom } = this.prefsOf(recipientPid);
    if (messagesFrom === 'household') return false;
    if (messagesFrom === 'favorites') return this.isFavoriteOf(recipientPid, senderPid);
    return true;
  }

  isBlockedEither(a: string, b: string): boolean {
    return this.db.prepare('SELECT 1 AS x FROM blocks WHERE (blocker_pid = ? AND blocked_pid = ?) OR (blocker_pid = ? AND blocked_pid = ?) LIMIT 1').get(a, b, b, a) !== undefined;
  }

  blockProfile(blockerPid: string, targetPid: string, now: number): BlockOutcome {
    return this.db.transaction((): BlockOutcome => {
      if (blockerPid === targetPid) return { result: 'self' };
      if (this.card(targetPid) === undefined) return { result: 'not_found' };
      if (this.relationOf(blockerPid, targetPid) === 'household') return { result: 'household' };
      this.db.prepare('INSERT OR IGNORE INTO blocks (blocker_pid, blocked_pid, created_at) VALUES (?, ?, ?)').run(blockerPid, targetPid, now);
      const { low, high } = pairOf(blockerPid, targetPid);
      const link = this.db.prepare('SELECT status FROM profile_friendships WHERE low_pid = ? AND high_pid = ?').get(low, high) as { status: string } | undefined;
      if (link !== undefined) {
        this.db.prepare('DELETE FROM profile_friendships WHERE low_pid = ? AND high_pid = ?').run(low, high);
        if (link.status === 'accepted') revokeLegacyFriendship(this.db, blockerPid, targetPid);
      }
      this.db
        .prepare('DELETE FROM join_requests WHERE (requester_pid = ? AND host_pid = ?) OR (requester_pid = ? AND host_pid = ?)')
        .run(blockerPid, targetPid, targetPid, blockerPid);
      return { result: 'ok', unlinked: link !== undefined };
    });
  }

  unblockProfile(blockerPid: string, targetPid: string): boolean {
    return Number(this.db.prepare('DELETE FROM blocks WHERE blocker_pid = ? AND blocked_pid = ?').run(blockerPid, targetPid).changes) === 1;
  }

  blockedOf(pid: string): { pid: string; handle: Handle }[] {
    const rows = this.db
      .prepare(
        `SELECT p.pid, p.handle_name, p.handle_tag FROM blocks b JOIN profiles p ON p.pid = b.blocked_pid
          WHERE b.blocker_pid = ? AND p.is_kid = 0 AND p.handle_name IS NOT NULL AND p.handle_tag IS NOT NULL
          ORDER BY b.created_at DESC`,
      )
      .all(pid) as unknown as { pid: string; handle_name: string; handle_tag: string }[];
    return rows.map((row) => ({ pid: row.pid, handle: handleOf(row.handle_name, row.handle_tag) }));
  }

  addReport(reporterPid: string, targetPid: string, reason: 'spam' | 'harassment' | 'other', details: string | undefined, now: number): ReportOutcome {
    return this.db.transaction((): ReportOutcome => {
      if (reporterPid === targetPid) return { result: 'self' };
      if (this.card(targetPid) === undefined) return { result: 'not_found' };
      const sent = this.db.prepare('SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM reports WHERE reporter_pid = ? AND created_at > ?').get(reporterPid, now - DAY_MS);
      if (Number(sent?.n ?? 0) >= REPORTS_PER_DAY) {
        return { result: 'rate_limited', retryAfterSec: Math.max(1, Math.ceil((Number(sent?.oldest ?? now) + DAY_MS - now) / 1000)) };
      }
      this.db
        .prepare('INSERT INTO reports (id, reporter_pid, target_pid, reason, details, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(randomUUID(), reporterPid, targetPid, reason, details ?? null, now);
      return { result: 'ok' };
    });
  }

  requestJoin(requesterPid: string, hostPid: string, now: number): JoinOutcome {
    return this.db.transaction((): JoinOutcome => {
      if (requesterPid === hostPid) return { result: 'self' };
      if (this.relationOf(requesterPid, hostPid) === undefined) return { result: 'not_found' };
      if (this.prefsOf(hostPid).watchWith === 'never') return { result: 'not_allowed' };
      const from = this.friendViewOf(hostPid, requesterPid, now);
      if (from === undefined) return { result: 'not_found' };
      const retryAfterSec = consumeRate(this.db, 'join_request', `${requesterPid}|${hostPid}`, JOIN_REQUESTS_PER_WINDOW, JOIN_WINDOW_MS, now);
      if (retryAfterSec !== undefined) return { result: 'rate_limited', retryAfterSec };
      const existing = this.db.prepare('SELECT created_at FROM join_requests WHERE requester_pid = ? AND host_pid = ?').get(requesterPid, hostPid);
      const fresh = existing === undefined || now - Number(existing.created_at) >= JOIN_NOTIFY_GAP_MS;
      if (fresh) {
        this.db
          .prepare(
            `INSERT INTO join_requests (requester_pid, host_pid, created_at) VALUES (?, ?, ?)
             ON CONFLICT(requester_pid, host_pid) DO UPDATE SET created_at = excluded.created_at`,
          )
          .run(requesterPid, hostPid, now);
      }
      return { result: 'ok', from, fresh };
    });
  }

  answerJoin(hostPid: string, requesterPid: string): boolean {
    return this.db.transaction((): boolean => {
      if (this.relationOf(hostPid, requesterPid) === undefined) return false;
      return Number(this.db.prepare('DELETE FROM join_requests WHERE requester_pid = ? AND host_pid = ?').run(requesterPid, hostPid).changes) === 1;
    });
  }

  audience(pid: string): { friends: string[]; household: string[] } {
    const friends = this.db
      .prepare(
        `SELECT CASE WHEN low_pid = ? THEN high_pid ELSE low_pid END AS pid FROM profile_friendships
         WHERE status = 'accepted' AND (low_pid = ? OR high_pid = ?)`,
      )
      .all(pid, pid, pid)
      .map((row) => String(row.pid));
    const household = this.db
      .prepare(
        `SELECT p.pid FROM profiles p
         WHERE p.account_id = (SELECT account_id FROM profiles WHERE pid = ?) AND p.pid <> ? AND p.is_kid = 0 AND p.pid IS NOT NULL
         ORDER BY p.created_at, p.id`,
      )
      .all(pid, pid)
      .map((row) => String(row.pid));
    return { friends, household };
  }

  listFriends(pid: string, now: number): FriendsOverview {
    const friends = this.db
      .prepare(
        `SELECT ${VIEW_COLUMNS} FROM profile_friendships f
         JOIN profiles p ON p.pid = CASE WHEN f.low_pid = ? THEN f.high_pid ELSE f.low_pid END
         LEFT JOIN profile_presence pr ON pr.profile_pid = p.pid
         WHERE f.status = 'accepted' AND (f.low_pid = ? OR f.high_pid = ?) AND p.is_kid = 0
         ORDER BY p.handle_name COLLATE NOCASE, p.handle_tag`,
      )
      .all(pid, pid, pid) as unknown as ViewRow[];
    const household = this.db
      .prepare(
        `SELECT ${VIEW_COLUMNS} FROM profiles p LEFT JOIN profile_presence pr ON pr.profile_pid = p.pid
         WHERE p.account_id = (SELECT account_id FROM profiles WHERE pid = ?) AND p.pid <> ? AND p.is_kid = 0 AND p.pid IS NOT NULL
         ORDER BY p.created_at, p.id`,
      )
      .all(pid, pid) as unknown as ViewRow[];
    const pending = this.db
      .prepare(
        `SELECT p.pid, p.handle_name, p.handle_tag, p.avatar_color, p.avatar, f.requested_by, f.created_at FROM profile_friendships f
         JOIN profiles p ON p.pid = CASE WHEN f.low_pid = ? THEN f.high_pid ELSE f.low_pid END
         WHERE f.status = 'pending' AND (f.low_pid = ? OR f.high_pid = ?) AND p.is_kid = 0
         ORDER BY f.created_at DESC`,
      )
      .all(pid, pid, pid) as unknown as {
      pid: string;
      handle_name: string;
      handle_tag: string;
      avatar_color: string;
      avatar: string | null;
      requested_by: string;
      created_at: number;
    }[];
    const requestView = (row: (typeof pending)[number]): FriendRequestView => {
      const view: FriendRequestView = {
        pid: row.pid,
        handle: handleOf(row.handle_name, row.handle_tag),
        avatarColor: row.avatar_color,
        createdAt: Number(row.created_at),
      };
      if (row.avatar !== null && row.avatar !== '') view.avatar = row.avatar;
      return view;
    };
    return {
      friends: friends.map((row) => this.presentView(pid, row, false, now)),
      household: household.map((row) => this.presentView(pid, row, true, now)),
      incoming: pending.filter((row) => row.requested_by !== pid).map(requestView),
      outgoing: pending.filter((row) => row.requested_by === pid).map(requestView),
    };
  }

  requestFriend(pid: string, handleKey: string, handleTag: string, now: number): RequestOutcome {
    return this.db.transaction((): RequestOutcome => {
      const target = this.db
        .prepare('SELECT pid, account_id, handle_name, handle_tag, avatar_color, avatar FROM profiles WHERE handle_key = ? AND handle_tag = ? AND is_kid = 0')
        .get(handleKey, handleTag) as
        | { pid: string | null; account_id: string; handle_name: string; handle_tag: string; avatar_color: string; avatar: string | null }
        | undefined;
      if (target === undefined || target.pid === null) return { result: 'not_found' };
      if (target.pid === pid) return { result: 'self' };
      if (this.isBlockedEither(pid, target.pid)) return { result: 'not_found' };
      const requester = this.db.prepare('SELECT account_id FROM profiles WHERE pid = ?').get(pid) as { account_id: string } | undefined;
      if (requester === undefined) return { result: 'not_found' };
      if (target.account_id === requester.account_id) return { result: 'already_friends' };
      const { low, high } = pairOf(pid, target.pid);
      const existing = this.db.prepare('SELECT status, requested_by FROM profile_friendships WHERE low_pid = ? AND high_pid = ?').get(low, high) as
        | { status: 'pending' | 'accepted'; requested_by: string }
        | undefined;
      if (existing?.status === 'accepted') return { result: 'already_friends' };
      if (existing !== undefined) {
        if (existing.requested_by === pid) return { result: 'already_requested' };
        if (this.countFriends(pid) >= MAX_FRIENDS) return { result: 'limit_reached' };
        this.db.prepare("UPDATE profile_friendships SET status = 'accepted', accepted_at = ? WHERE low_pid = ? AND high_pid = ?").run(now, low, high);
        const selfView = this.subjectView(pid, now);
        const otherView = this.subjectView(target.pid, now);
        return selfView === undefined || otherView === undefined ? { result: 'not_found' } : { result: 'accepted', self: selfView, other: otherView };
      }
      if (this.countOutgoing(pid) >= MAX_OUTGOING_REQUESTS || this.countFriends(pid) >= MAX_FRIENDS) return { result: 'limit_reached' };
      this.db
        .prepare("INSERT INTO profile_friendships (low_pid, high_pid, requested_by, status, created_at) VALUES (?, ?, ?, 'pending', ?)")
        .run(low, high, pid, now);
      const mine = this.card(pid);
      if (mine === undefined) return { result: 'not_found' };
      const outgoing: FriendRequestView = {
        pid: target.pid,
        handle: handleOf(target.handle_name, target.handle_tag),
        avatarColor: target.avatar_color,
        createdAt: now,
      };
      if (target.avatar !== null && target.avatar !== '') outgoing.avatar = target.avatar;
      const incoming: FriendRequestView = { pid: mine.pid, handle: mine.handle, avatarColor: mine.avatarColor, createdAt: now };
      if (mine.avatar !== undefined) incoming.avatar = mine.avatar;
      return { result: 'sent', outgoing, incoming };
    });
  }

  acceptRequest(pid: string, otherPid: string, now: number): AcceptOutcome {
    return this.db.transaction((): AcceptOutcome => {
      const { low, high } = pairOf(pid, otherPid);
      const row = this.db
        .prepare("SELECT requested_by FROM profile_friendships WHERE low_pid = ? AND high_pid = ? AND status = 'pending'")
        .get(low, high) as { requested_by: string } | undefined;
      if (row === undefined || row.requested_by === pid) return { result: 'not_found' };
      if (this.countFriends(pid) >= MAX_FRIENDS) return { result: 'limit_reached' };
      this.db.prepare("UPDATE profile_friendships SET status = 'accepted', accepted_at = ? WHERE low_pid = ? AND high_pid = ?").run(now, low, high);
      const self = this.subjectView(pid, now);
      const other = this.subjectView(otherPid, now);
      return self === undefined || other === undefined ? { result: 'not_found' } : { result: 'ok', self, other };
    });
  }

  declineRequest(pid: string, otherPid: string): boolean {
    const { low, high } = pairOf(pid, otherPid);
    return Number(this.db.prepare("DELETE FROM profile_friendships WHERE low_pid = ? AND high_pid = ? AND status = 'pending'").run(low, high).changes) === 1;
  }

  removeFriend(pid: string, otherPid: string): boolean {
    const { low, high } = pairOf(pid, otherPid);
    return this.db.transaction(() => {
      const removed = Number(this.db.prepare("DELETE FROM profile_friendships WHERE low_pid = ? AND high_pid = ? AND status = 'accepted'").run(low, high).changes) === 1;
      if (removed) revokeLegacyFriendship(this.db, pid, otherPid);
      if (removed) this.db.prepare('DELETE FROM profile_relations WHERE (owner_pid = ? AND target_pid = ?) OR (owner_pid = ? AND target_pid = ?)').run(pid, otherPid, otherPid, pid);
      return removed;
    });
  }

  private countFriends(pid: string): number {
    const row = this.db.prepare("SELECT COUNT(*) AS n FROM profile_friendships WHERE status = 'accepted' AND (low_pid = ? OR high_pid = ?)").get(pid, pid);
    return Number(row?.n ?? 0);
  }

  private countOutgoing(pid: string): number {
    const row = this.db.prepare("SELECT COUNT(*) AS n FROM profile_friendships WHERE status = 'pending' AND requested_by = ?").get(pid);
    return Number(row?.n ?? 0);
  }

  private relationOf(viewerPid: string, targetPid: string): 'household' | 'friend' | undefined {
    const target = this.db.prepare('SELECT account_id FROM profiles WHERE pid = ? AND is_kid = 0').get(targetPid) as { account_id: string } | undefined;
    if (target === undefined) return undefined;
    const viewer = this.db.prepare('SELECT account_id FROM profiles WHERE pid = ?').get(viewerPid) as { account_id: string } | undefined;
    if (viewer === undefined) return undefined;
    if (viewer.account_id === target.account_id) return 'household';
    if (this.isBlockedEither(viewerPid, targetPid)) return undefined;
    const { low, high } = pairOf(viewerPid, targetPid);
    const friend = this.db.prepare("SELECT 1 AS x FROM profile_friendships WHERE low_pid = ? AND high_pid = ? AND status = 'accepted'").get(low, high);
    return friend === undefined ? undefined : 'friend';
  }

  friendLibrary(
    viewerPid: string,
    targetPid: string,
    type: 'movie' | 'series' | undefined,
    limit: number,
    offset: number,
  ): { items: SharedLibraryItem[]; total: number } | undefined {
    const relation = this.relationOf(viewerPid, targetPid);
    if (relation === undefined) return undefined;
    if (relation === 'friend' && this.prefsOf(targetPid).libraryVisibility !== 'friends') return { items: [], total: 0 };
    const visibility = relation === 'household' ? '' : "AND li.visibility = 'friends'";
    const typeClause = type === undefined ? '' : 'AND li.type = ?';
    const base = `FROM library_items li JOIN profiles p ON p.id = li.profile_id
      WHERE p.pid = ? AND p.is_kid = 0 AND li.removed = 0 ${visibility} ${typeClause}`;
    const params: (string | number)[] = type === undefined ? [targetPid] : [targetPid, type];
    const total = this.db.prepare(`SELECT COUNT(*) AS n ${base}`).get(...params);
    const rows = this.db
      .prepare(`SELECT li.type, li.tmdb_id, li.imdb_id, li.title, li.poster, li.added_at ${base} ORDER BY li.added_at DESC, li.title_ref LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as unknown as {
      type: 'movie' | 'series';
      tmdb_id: number | null;
      imdb_id: string | null;
      title: string;
      poster: string | null;
      added_at: string;
    }[];
    return {
      total: Number(total?.n ?? 0),
      items: rows.map((row) => ({
        type: row.type,
        tmdbId: row.tmdb_id,
        imdbId: row.imdb_id,
        title: row.title,
        poster: row.poster,
        addedAt: row.added_at,
      })),
    };
  }

  friendHistory(viewerPid: string, targetPid: string, limit: number): HistoryOutcome {
    const relation = this.relationOf(viewerPid, targetPid);
    if (relation === undefined) return { result: 'unknown' };
    if (relation === 'friend' && !this.prefsOf(targetPid).historyVisible) return { result: 'hidden' };
    const rows = this.db
      .prepare(
        `SELECT pg.type, pg.tmdb_id, pg.season, pg.episode, pg.position_sec, pg.duration_sec, pg.updated_at, pg.finished, li.title, li.poster
         FROM progress pg
         JOIN profiles p ON p.id = pg.profile_id
         LEFT JOIN library_items li ON li.profile_id = pg.profile_id AND li.type = pg.type AND li.title_ref = pg.title_ref
         WHERE p.pid = ? AND p.is_kid = 0 AND pg.tmdb_id IS NOT NULL
           AND pg.manual = 0 AND NOT (pg.finished = 1 AND pg.duration_sec = 0)
         ORDER BY pg.updated_at DESC, pg.season DESC, pg.episode DESC
         LIMIT ?`,
      )
      .all(targetPid, limit) as unknown as {
      type: 'movie' | 'series';
      tmdb_id: number;
      season: number;
      episode: number;
      position_sec: number;
      duration_sec: number;
      updated_at: string;
      finished: number;
      title: string | null;
      poster: string | null;
    }[];
    const items = rows.map((row): HistoryItem => {
      const item: HistoryItem = {
        type: row.type,
        tmdbId: Number(row.tmdb_id),
        pos: Number(row.position_sec),
        watched: Number(row.finished) === 1,
        updatedAt: Number.isFinite(Date.parse(row.updated_at)) ? Date.parse(row.updated_at) : 0,
      };
      if (row.title !== null) item.title = row.title;
      if (row.poster !== null && row.poster !== '') item.poster = row.poster;
      if (row.type === 'series') {
        item.season = Number(row.season);
        item.episode = Number(row.episode);
      }
      if (Number(row.duration_sec) > 0) item.duration = Number(row.duration_sec);
      return item;
    });
    return { result: 'ok', items };
  }

  private friendGate(viewerPid: string, targetPid: string, need: GateNeed): FriendGate {
    const relation = this.relationOf(viewerPid, targetPid);
    if (relation === 'household') return 'ok';
    if (this.isBlockedEither(viewerPid, targetPid) || relation !== 'friend') return 'unknown';
    if (need.history === true || need.activity === true || (need.feed === true && need.volunteer !== true)) {
      const presence = this.db.prepare('SELECT status FROM profile_presence WHERE profile_pid = ?').get(targetPid) as { status: string } | undefined;
      if (presence?.status === 'invisible') return 'hidden';
    }
    if (need.history === true && !this.prefsOf(targetPid).historyVisible) return 'hidden';
    if (need.activity === true && !this.activityVisibleTo(targetPid, viewerPid)) return 'hidden';
    if (need.feed === true) {
      const relation = this.relationRow(viewerPid, targetPid);
      if (relation !== undefined && (Number(relation.muted) === 1 || Number(relation.hide_activity) === 1)) return 'hidden';
    }
    return 'ok';
  }

  private homeFriendPids(viewerPid: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT pid FROM (
           SELECT p.pid, 0 AS rank, p.handle_name, p.handle_tag FROM profiles p
            WHERE p.account_id = (SELECT account_id FROM profiles WHERE pid = ?) AND p.pid <> ? AND p.is_kid = 0 AND p.pid IS NOT NULL
           UNION
           SELECT p.pid, 1 AS rank, p.handle_name, p.handle_tag FROM profile_friendships f
             JOIN profiles p ON p.pid = CASE WHEN f.low_pid = ? THEN f.high_pid ELSE f.low_pid END
            WHERE f.status = 'accepted' AND (f.low_pid = ? OR f.high_pid = ?) AND p.is_kid = 0
         )
         GROUP BY pid
         ORDER BY MIN(rank), handle_name COLLATE NOCASE, handle_tag
         LIMIT ?`,
      )
      .all(viewerPid, viewerPid, viewerPid, viewerPid, viewerPid, MAX_FRIENDS) as unknown as { pid: string }[];
    return rows.map((row) => row.pid);
  }

  private homePersonView(viewerPid: string, targetPid: string, now: number): FriendView | undefined {
    const row = this.viewRow(targetPid);
    if (row === undefined) return undefined;
    return this.presentView(viewerPid, row, this.relationOf(viewerPid, targetPid) === 'household', now);
  }

  homeWatching(viewerPid: string, limit: number, now: number): HomeWatchingItem[] {
    const since = new Date(now - HOME_WINDOW_MS).toISOString();
    const items: HomeWatchingItem[] = [];
    for (const friendPid of this.homeFriendPids(viewerPid)) {
      const row = this.db
        .prepare(
          `SELECT pg.type, pg.tmdb_id, pg.season, pg.episode, pg.position_sec, pg.duration_sec, pg.updated_at, pg.finished, li.title, li.poster
             FROM progress pg
             JOIN profiles p ON p.id = pg.profile_id
             LEFT JOIN library_items li ON li.profile_id = pg.profile_id AND li.type = pg.type AND li.title_ref = pg.title_ref
            WHERE p.pid = ? AND p.is_kid = 0 AND pg.tmdb_id IS NOT NULL AND pg.updated_at >= ? AND ${HOME_PROGRESS_FILTER}
            ORDER BY pg.updated_at DESC, pg.season DESC, pg.episode DESC
            LIMIT 1`,
        )
        .get(friendPid, since) as unknown as HomeProgressRow | undefined;
      if (row === undefined || this.friendGate(viewerPid, friendPid, { history: true, activity: true, feed: true }) !== 'ok') continue;
      const view = this.homePersonView(viewerPid, friendPid, now);
      if (view === undefined) continue;
      const item: HomeWatchingItem = {
        friend: homeFriendOf(view),
        media: homeMediaOf(row),
        pos: Number(row.position_sec),
        finished: Number(row.finished) === 1,
        live: view.watching !== undefined,
        updatedAt: isoMs(row.updated_at),
      };
      if (Number(row.duration_sec) > 0) item.duration = Number(row.duration_sec);
      items.push(item);
    }
    items.sort((a, b) => b.updatedAt - a.updatedAt || a.friend.pid.localeCompare(b.friend.pid));
    return items.slice(0, limit);
  }

  friendsProgressFor(viewerPid: string, titles: readonly HomeTitleRef[], now: number): HomeTitleProgress[] {
    if (titles.length === 0) return [];
    const since = new Date(now - HOME_WINDOW_MS).toISOString();
    const titleClause = titles.map(() => '(pg.type = ? AND pg.tmdb_id = ?)').join(' OR ');
    const titleParams = titles.flatMap((title) => [title.type, title.tmdbId]);
    const items: HomeTitleProgress[] = [];
    for (const friendPid of this.homeFriendPids(viewerPid)) {
      const rows = this.db
        .prepare(
          `SELECT pg.type, pg.tmdb_id, pg.season, pg.episode, pg.position_sec, pg.duration_sec, pg.updated_at, pg.finished
             FROM progress pg
             JOIN profiles p ON p.id = pg.profile_id
            WHERE p.pid = ? AND p.is_kid = 0 AND pg.updated_at >= ? AND ${HOME_PROGRESS_FILTER} AND (${titleClause})
            ORDER BY pg.season DESC, pg.episode DESC, pg.position_sec DESC`,
        )
        .all(friendPid, since, ...titleParams) as unknown as HomeProgressRow[];
      const best = new Map<string, HomeProgressRow>();
      for (const row of rows) {
        const key = `${row.type}:${row.tmdb_id}`;
        if (!best.has(key)) best.set(key, row);
      }
      if (best.size === 0 || this.friendGate(viewerPid, friendPid, { history: true, activity: true, feed: true }) !== 'ok') continue;
      const view = this.homePersonView(viewerPid, friendPid, now);
      if (view === undefined) continue;
      const friend = homeFriendOf(view);
      for (const row of best.values()) {
        const item: HomeTitleProgress = {
          friend,
          type: row.type,
          tmdbId: Number(row.tmdb_id),
          pos: Number(row.position_sec),
          finished: Number(row.finished) === 1,
          updatedAt: isoMs(row.updated_at),
        };
        if (row.type === 'series') {
          item.season = Number(row.season);
          item.episode = Number(row.episode);
        }
        if (Number(row.duration_sec) > 0) item.duration = Number(row.duration_sec);
        items.push(item);
      }
    }
    items.sort((a, b) => b.updatedAt - a.updatedAt || a.friend.pid.localeCompare(b.friend.pid));
    return items;
  }

  setRecommendation(pid: string, input: RecommendationInput, now: number): 'ok' | 'limit_reached' {
    const existing = this.db.prepare('SELECT 1 AS x FROM recommendations WHERE pid = ? AND type = ? AND tmdb_id = ?').get(pid, input.type, input.tmdbId);
    if (existing === undefined) {
      const count = this.db.prepare('SELECT COUNT(*) AS n FROM recommendations WHERE pid = ?').get(pid) as { n: number };
      if (Number(count.n) >= MAX_RECOMMENDATIONS) return 'limit_reached';
    }
    this.db
      .prepare(
        `INSERT INTO recommendations (pid, type, tmdb_id, title, poster, word, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(pid, type, tmdb_id) DO UPDATE SET title = excluded.title, poster = excluded.poster, word = excluded.word, created_at = excluded.created_at`,
      )
      .run(pid, input.type, input.tmdbId, input.title, input.poster ?? null, input.word, now);
    return 'ok';
  }

  deleteRecommendation(pid: string, type: MediaKind, tmdbId: number): void {
    this.db.prepare('DELETE FROM recommendations WHERE pid = ? AND type = ? AND tmdb_id = ?').run(pid, type, tmdbId);
  }

  homeRecommendations(viewerPid: string, before: number | undefined, limit: number, now: number): HomeRecommendation[] {
    const visible = this.homeFriendPids(viewerPid).filter((friendPid) => this.friendGate(viewerPid, friendPid, RECOMMENDATION_NEED) === 'ok');
    if (visible.length === 0) return [];
    const rows = this.db
      .prepare(
        `SELECT pid, type, tmdb_id, title, poster, word, created_at FROM recommendations
          WHERE pid IN (${visible.map(() => '?').join(', ')}) AND created_at < ?
          ORDER BY created_at DESC, pid
          LIMIT ?`,
      )
      .all(...visible, before ?? Number.MAX_SAFE_INTEGER, limit) as unknown as RecommendationRow[];
    const friends = new Map<string, HomeFriend>();
    const items: HomeRecommendation[] = [];
    for (const row of rows) {
      let friend = friends.get(row.pid);
      if (friend === undefined) {
        const view = this.homePersonView(viewerPid, row.pid, now);
        if (view === undefined) continue;
        friend = homeFriendOf(view);
        friends.set(row.pid, friend);
      }
      items.push({ friend, media: recommendationMediaOf(row), word: row.word, createdAt: Number(row.created_at) });
    }
    return items;
  }

  private peersOf(pid: string): Card[] {
    const rows = this.db
      .prepare(
        `SELECT p.pid, p.handle_name, p.handle_tag, p.avatar_color, p.avatar FROM profile_friendships f
           JOIN profiles p ON p.pid = CASE WHEN f.low_pid = ? THEN f.high_pid ELSE f.low_pid END
          WHERE f.status = 'accepted' AND (f.low_pid = ? OR f.high_pid = ?) AND p.is_kid = 0
         UNION
         SELECT p.pid, p.handle_name, p.handle_tag, p.avatar_color, p.avatar FROM profiles p
          WHERE p.account_id = (SELECT account_id FROM profiles WHERE pid = ?) AND p.pid <> ? AND p.is_kid = 0 AND p.pid IS NOT NULL`,
      )
      .all(pid, pid, pid, pid, pid) as unknown as { pid: string; handle_name: string; handle_tag: string; avatar_color: string; avatar: string | null }[];
    return rows.map((row) => ({
      pid: row.pid,
      handle: handleOf(row.handle_name, row.handle_tag),
      avatarColor: row.avatar_color,
      ...(row.avatar !== null && row.avatar !== '' ? { avatar: row.avatar } : {}),
    }));
  }

  private accessOf(viewer: string, scope: ConvScope): ConvAccess {
    if (scope.kind === 'group') return this.isMember(viewer, scope.id) ? 'ok' : 'unknown';
    if (scope.peer === viewer) return 'self';
    if (this.card(scope.peer) === undefined) return 'unknown';
    if (this.isBlockedEither(viewer, scope.peer)) return 'unknown';
    return this.relationOf(viewer, scope.peer) === undefined ? 'not_friend' : 'ok';
  }

  private isMember(pid: string, groupId: string): boolean {
    return this.db.prepare('SELECT 1 AS x FROM social_group_members WHERE group_id = ? AND pid = ?').get(groupId, pid) !== undefined;
  }

  private memberCount(groupId: string): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM social_group_members WHERE group_id = ?').get(groupId);
    return Number(row?.n ?? 0);
  }

  private recipientsOf(viewer: string, scope: ConvScope): string[] {
    if (scope.kind === 'dm') return [scope.peer];
    return this.db
      .prepare(
        `SELECT m.pid FROM social_group_members m JOIN profiles p ON p.pid = m.pid
          WHERE m.group_id = ? AND m.pid <> ? AND p.is_kid = 0
            AND NOT EXISTS (SELECT 1 FROM blocks bk WHERE (bk.blocker_pid = ? AND bk.blocked_pid = m.pid) OR (bk.blocker_pid = m.pid AND bk.blocked_pid = ?))
          ORDER BY m.joined_at, m.pid`,
      )
      .all(scope.id, viewer, viewer, viewer)
      .map((row) => String(row.pid));
  }

  private inScope(messageId: string, viewer: string, scope: ConvScope): boolean {
    const s = scopeSql(scope, viewer);
    return this.db.prepare(`SELECT 1 AS x FROM messages m WHERE m.id = ? AND ${s.sql}`).get(messageId, ...s.params) !== undefined;
  }

  private reactionsFor(viewer: string, ids: string[]): Map<string, ReactionView[]> {
    const out = new Map<string, ReactionView[]>();
    if (ids.length === 0) return out;
    const rows = this.db
      .prepare(
        `SELECT message_id, emoji, COUNT(*) AS n, MAX(CASE WHEN pid = ? THEN 1 ELSE 0 END) AS mine
           FROM message_reactions WHERE message_id IN (${marks(ids)})
          GROUP BY message_id, emoji ORDER BY message_id, MIN(created_at), emoji`,
      )
      .all(viewer, ...ids);
    for (const row of rows) {
      const id = String(row.message_id);
      const list = out.get(id) ?? [];
      list.push({ emoji: String(row.emoji), count: Number(row.n), mine: Number(row.mine) === 1 });
      out.set(id, list);
    }
    return out;
  }

  private pollsFor(viewer: string, ids: string[]): Map<string, PollView> {
    const out = new Map<string, PollView>();
    if (ids.length === 0) return out;
    const rows = this.db
      .prepare(
        `SELECT p.message_id, p.question, p.closed, o.id, o.label,
                (SELECT COUNT(*) FROM poll_votes v WHERE v.option_id = o.id) AS votes,
                (SELECT COUNT(*) FROM poll_votes v WHERE v.option_id = o.id AND v.pid = ?) AS mine
           FROM polls p JOIN poll_options o ON o.poll_id = p.message_id
          WHERE p.message_id IN (${marks(ids)})
          ORDER BY o.position`,
      )
      .all(viewer, ...ids);
    for (const row of rows) {
      const id = String(row.message_id);
      let poll = out.get(id);
      if (poll === undefined) {
        poll = { id, question: String(row.question), options: [], closed: Number(row.closed) === 1 };
        out.set(id, poll);
      }
      poll.options.push({ id: String(row.id), label: String(row.label), votes: Number(row.votes), mine: Number(row.mine) === 1 });
    }
    return out;
  }

  private messageViewOf(viewer: string, row: MessageRow): MessageView {
    const reactions = this.reactionsFor(viewer, [row.id]).get(row.id) ?? [];
    return toMessageView(viewer, row, reactions, this.pollsFor(viewer, [row.id]).get(row.id));
  }

  private messageViewsOf(viewer: string, rows: MessageRow[]): MessageView[] {
    const ids = rows.map((row) => row.id);
    const reactions = this.reactionsFor(viewer, ids);
    const polls = this.pollsFor(viewer, ids);
    return rows.map((row) => toMessageView(viewer, row, reactions.get(row.id) ?? [], polls.get(row.id)));
  }

  private rowOf(id: string): MessageRow | undefined {
    return this.db.prepare(`SELECT ${MESSAGE_COLUMNS} FROM messages WHERE id = ?`).get(id) as unknown as MessageRow | undefined;
  }

  private lastOf(viewer: string, scope: ConvScope): MessageView | undefined {
    const s = scopeSql(scope, viewer);
    const row = this.db
      .prepare(`SELECT ${MESSAGE_COLUMNS} FROM messages m WHERE ${s.sql} ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1`)
      .get(...s.params) as unknown as MessageRow | undefined;
    return row === undefined ? undefined : this.messageViewOf(viewer, row);
  }

  private unreadOf(viewer: string, scope: ConvScope): number {
    if (scope.kind === 'dm') {
      const row = this.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE from_pid = ? AND to_pid = ? AND read_at IS NULL').get(scope.peer, viewer);
      return Number(row?.n ?? 0);
    }
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM messages m JOIN social_group_members g ON g.group_id = m.group_id AND g.pid = ?
          WHERE m.group_id = ? AND m.from_pid <> ? AND m.created_at > g.read_at AND ${NOT_BLOCKED_AUTHOR_SQL}`,
      )
      .get(viewer, scope.id, viewer, viewer, viewer);
    return Number(row?.n ?? 0);
  }

  memberView(viewer: string, pid: string, now: number): FriendView | undefined {
    const row = this.db
      .prepare(`SELECT ${VIEW_COLUMNS} FROM profiles p LEFT JOIN profile_presence pr ON pr.profile_pid = p.pid WHERE p.pid = ? AND p.is_kid = 0`)
      .get(pid) as unknown as ViewRow | undefined;
    if (row === undefined || row.handle_name === null) return undefined;
    const relation = this.relationOf(viewer, pid);
    if (relation === undefined) return strangerView(row);
    return this.presentView(viewer, row, relation === 'household', now);
  }

  private groupConversation(viewer: string, groupId: string, name: string, now: number): GroupConversationView {
    const memberRows = this.db
      .prepare(
        `SELECT m.pid FROM social_group_members m JOIN profiles p ON p.pid = m.pid
          WHERE m.group_id = ? AND m.pid <> ? AND p.is_kid = 0 ORDER BY m.joined_at, m.pid`,
      )
      .all(groupId, viewer);
    const members: FriendView[] = [];
    for (const row of memberRows) {
      const pid = String(row.pid);
      const member = this.memberView(viewer, pid, now);
      if (member !== undefined) members.push(member);
    }
    const scope: ConvScope = { kind: 'group', id: groupId };
    const owner = this.db.prepare('SELECT created_by FROM social_groups WHERE id = ?').get(groupId);
    const view: GroupConversationView = {
      conv: convKey(scope),
      group: { id: groupId, name, ownerPid: String(owner?.created_by ?? ''), members },
      unread: this.unreadOf(viewer, scope),
    };
    const last = this.lastOf(viewer, scope);
    if (last !== undefined) view.last = last;
    return view;
  }

  conversations(pid: string, now: number): ConversationView[] {
    const items: { view: ConversationView; name: string; tag: string; at: number }[] = [];
    for (const peer of this.peersOf(pid)) {
      const scope: ConvScope = { kind: 'dm', peer: peer.pid };
      const view: DirectConversationView = {
        conv: convKey(scope),
        pid: peer.pid,
        handle: peer.handle,
        avatarColor: peer.avatarColor,
        unread: this.unreadOf(pid, scope),
      };
      const last = this.lastOf(pid, scope);
      if (last !== undefined) view.last = last;
      items.push({ view, name: peer.handle.name, tag: peer.handle.tag, at: last?.createdAt ?? 0 });
    }
    const groups = this.db
      .prepare('SELECT g.id, g.name FROM social_group_members m JOIN social_groups g ON g.id = m.group_id WHERE m.pid = ?')
      .all(pid);
    for (const row of groups) {
      const view = this.groupConversation(pid, String(row.id), String(row.name), now);
      items.push({ view, name: view.group.name, tag: '', at: view.last?.createdAt ?? 0 });
    }
    return items
      .sort((a, b) => b.at - a.at || a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.tag.localeCompare(b.tag))
      .map((item) => item.view);
  }

  convMessages(viewer: string, scope: ConvScope, before: number | undefined, limit: number): MessagesOutcome {
    const access = this.accessOf(viewer, scope);
    if (access !== 'ok') return { result: access };
    const s = scopeSql(scope, viewer);
    const rows = this.db
      .prepare(
        `SELECT ${MESSAGE_COLUMNS} FROM messages m
          WHERE ${s.sql} AND m.created_at < ?
          ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?`,
      )
      .all(...s.params, before ?? Number.MAX_SAFE_INTEGER, limit) as unknown as MessageRow[];
    return { result: 'ok', messages: this.messageViewsOf(viewer, rows).reverse() };
  }

  sendConvMessage(viewer: string, scope: ConvScope, input: NewMessage, now: number): SendOutcome {
    return this.db.transaction((): SendOutcome => {
      const access = this.accessOf(viewer, scope);
      if (access !== 'ok') return { result: access };
      if (scope.kind === 'dm' && !this.acceptsMessagesFrom(scope.peer, viewer)) return { result: 'not_allowed' };
      const retryAfterSec = this.retryAfter(SENT_MESSAGES_SQL, viewer, MESSAGES_PER_MINUTE, now);
      if (retryAfterSec !== undefined) return { result: 'limit_reached', retryAfterSec };
      if (input.replyTo !== undefined && !this.inScope(input.replyTo, viewer, scope)) return { result: 'reply_unknown' };
      return { result: 'sent', ...this.insertConvMessage(viewer, scope, input, now) };
    });
  }

  shareConv(viewer: string, scopes: readonly ConvScope[], input: NewMessage, now: number): ShareConvOutcome {
    return this.db.transaction((): ShareConvOutcome => {
      for (const scope of scopes) {
        const access = this.accessOf(viewer, scope);
        if (access !== 'ok') return { result: access, scope };
        if (scope.kind === 'dm' && !this.acceptsMessagesFrom(scope.peer, viewer)) return { result: 'not_allowed', scope };
      }
      const recent = this.db.prepare(SENT_MESSAGES_SQL).get(viewer, now - WRITE_WINDOW_MS);
      if (Number(recent?.n ?? 0) + scopes.length > MESSAGES_PER_MINUTE) {
        const oldest = Number(recent?.oldest ?? now);
        return { result: 'limit_reached', retryAfterSec: Math.max(1, Math.ceil((oldest + WRITE_WINDOW_MS - now) / 1000)) };
      }
      return { result: 'sent', sent: scopes.map((scope) => this.insertConvMessage(viewer, scope, input, now)) };
    });
  }

  private insertConvMessage(viewer: string, scope: ConvScope, input: NewMessage, now: number): { message: MessageView; notices: Notice<MessageView>[] } {
    {
      const dm = scope.kind === 'dm';
      const row: MessageRow = {
        id: randomUUID(),
        from_pid: viewer,
        to_pid: dm ? scope.peer : null,
        group_id: dm ? null : scope.id,
        kind: input.kind,
        body: input.body,
        context: input.context === undefined ? null : JSON.stringify(contextOf(input.context)),
        payload: payloadOf(input),
        reply_to: input.replyTo ?? null,
        created_at: now,
        read_at: null,
      };
      this.db
        .prepare(
          `INSERT INTO messages (id, from_pid, to_pid, group_id, kind, body, context, payload, reply_to, created_at, read_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        )
        .run(row.id, row.from_pid, row.to_pid, row.group_id, row.kind, row.body, row.context, row.payload, row.reply_to, row.created_at);
      if (input.kind === 'poll' && input.poll !== undefined) {
        this.db.prepare('INSERT INTO polls (message_id, question, closed) VALUES (?, ?, 0)').run(row.id, input.poll.question);
        input.poll.options.forEach((label, position) => {
          this.db
            .prepare('INSERT INTO poll_options (id, poll_id, position, label) VALUES (?, ?, ?, ?)')
            .run(randomUUID(), row.id, position, label);
        });
      }
      const notices = this.recipientsOf(viewer, scope).map(
        (pid): Notice<MessageView> => ({ pid, conv: convKey(recipientScope(viewer, scope)), payload: this.messageViewOf(pid, row) }),
      );
      return { message: this.messageViewOf(viewer, row), notices };
    }
  }

  markConvRead(viewer: string, scope: ConvScope, now: number): ReadOutcome {
    return this.db.transaction((): ReadOutcome => {
      const access = this.accessOf(viewer, scope);
      if (access !== 'ok') return { result: access };
      if (scope.kind === 'dm') {
        const changes = this.db
          .prepare('UPDATE messages SET read_at = ? WHERE from_pid = ? AND to_pid = ? AND read_at IS NULL')
          .run(now, scope.peer, viewer).changes;
        return { result: 'ok', count: Number(changes), at: now, peer: scope.peer };
      }
      const count = this.unreadOf(viewer, scope);
      this.db.prepare('UPDATE social_group_members SET read_at = ? WHERE group_id = ? AND pid = ?').run(now, scope.id, viewer);
      return { result: 'ok', count, at: now };
    });
  }

  toggleReaction(viewer: string, scope: ConvScope, messageId: string, emoji: string, now: number): ReactionOutcome {
    return this.db.transaction((): ReactionOutcome => {
      const access = this.accessOf(viewer, scope);
      if (access !== 'ok') return { result: access };
      if (!this.inScope(messageId, viewer, scope)) return { result: 'message_not_found' };
      if (scope.kind === 'dm' && !this.acceptsMessagesFrom(scope.peer, viewer)) return { result: 'not_allowed' };
      const existing = this.db
        .prepare('SELECT 1 AS x FROM message_reactions WHERE message_id = ? AND pid = ? AND emoji = ?')
        .get(messageId, viewer, emoji);
      if (existing === undefined) {
        const distinct = this.db.prepare('SELECT COUNT(*) AS n FROM message_reactions WHERE message_id = ? AND pid = ?').get(messageId, viewer);
        if (Number(distinct?.n ?? 0) >= MAX_EMOJIS_PER_MESSAGE) return { result: 'too_many_emojis' };
      }
      const retryAfterSec = consumeRate(this.db, 'reaction', viewer, REACTIONS_PER_MINUTE, WRITE_WINDOW_MS, now);
      if (retryAfterSec !== undefined) return { result: 'rate_limited', retryAfterSec };
      if (existing !== undefined) {
        this.db.prepare('DELETE FROM message_reactions WHERE message_id = ? AND pid = ? AND emoji = ?').run(messageId, viewer, emoji);
      } else {
        this.db
          .prepare('INSERT INTO message_reactions (message_id, pid, emoji, created_at) VALUES (?, ?, ?, ?)')
          .run(messageId, viewer, emoji, now);
      }
      const notices = this.recipientsOf(viewer, scope).map(
        (pid): Notice<ReactionView[]> => ({
          pid,
          conv: convKey(recipientScope(viewer, scope)),
          payload: this.reactionsFor(pid, [messageId]).get(messageId) ?? [],
        }),
      );
      return { result: 'ok', reactions: this.reactionsFor(viewer, [messageId]).get(messageId) ?? [], notices };
    });
  }

  votePoll(viewer: string, scope: ConvScope, pollId: string, optionId: string, now: number): VoteOutcome {
    return this.db.transaction((): VoteOutcome => {
      const access = this.accessOf(viewer, scope);
      if (access !== 'ok') return { result: access };
      const s = scopeSql(scope, viewer);
      const poll = this.db
        .prepare(`SELECT p.closed FROM polls p JOIN messages m ON m.id = p.message_id WHERE p.message_id = ? AND ${s.sql}`)
        .get(pollId, ...s.params) as { closed: number } | undefined;
      if (poll === undefined) return { result: 'poll_not_found' };
      if (this.db.prepare('SELECT 1 AS x FROM poll_options WHERE id = ? AND poll_id = ?').get(optionId, pollId) === undefined) {
        return { result: 'option_unknown' };
      }
      if (Number(poll.closed) === 1) return { result: 'poll_closed' };
      if (this.db.prepare('SELECT 1 AS x FROM poll_votes WHERE poll_id = ? AND pid = ?').get(pollId, viewer) !== undefined) {
        return { result: 'already_voted' };
      }
      this.db
        .prepare('INSERT INTO poll_votes (poll_id, pid, option_id, created_at) VALUES (?, ?, ?, ?)')
        .run(pollId, viewer, optionId, now);
      const own = this.pollsFor(viewer, [pollId]).get(pollId);
      if (own === undefined) return { result: 'poll_not_found' };
      const notices: Notice<PollView>[] = [];
      for (const pid of this.recipientsOf(viewer, scope)) {
        const view = this.pollsFor(pid, [pollId]).get(pollId);
        if (view !== undefined) notices.push({ pid, conv: convKey(recipientScope(viewer, scope)), payload: view });
      }
      return { result: 'ok', poll: own, notices };
    });
  }

  typingNotices(viewer: string, scope: ConvScope): TypingOutcome {
    const access = this.accessOf(viewer, scope);
    if (access !== 'ok') return { result: access };
    if (scope.kind === 'dm' && !this.acceptsMessagesFrom(scope.peer, viewer)) return { result: 'not_allowed' };
    const conv = convKey(recipientScope(viewer, scope));
    return { result: 'ok', notices: this.recipientsOf(viewer, scope).map((pid) => ({ pid, conv, payload: null })) };
  }

  private inviteRefusal(owner: string, pids: readonly string[]): { result: 'not_friend' } | { result: 'not_allowed'; refused: string[] } | undefined {
    const refused: string[] = [];
    let notFriend = false;
    for (const pid of pids) {
      if (this.isBlockedEither(owner, pid)) refused.push(pid);
      else if (this.relationOf(owner, pid) === undefined) notFriend = true;
      else if (!this.acceptsMessagesFrom(pid, owner)) refused.push(pid);
    }
    if (notFriend) return { result: 'not_friend' };
    return refused.length > 0 ? { result: 'not_allowed', refused } : undefined;
  }

  createGroup(viewer: string, name: string, memberPids: string[], now: number): CreateGroupOutcome {
    return this.db.transaction((): CreateGroupOutcome => {
      if (memberPids.includes(viewer)) return { result: 'self' };
      const refusal = this.inviteRefusal(viewer, memberPids);
      if (refusal !== undefined) return refusal;
      const retryAfterSec = consumeRate(this.db, 'group_create', viewer, GROUPS_PER_HOUR, HOUR_MS, now);
      if (retryAfterSec !== undefined) return { result: 'rate_limited', retryAfterSec };
      const id = randomUUID();
      this.db.prepare('INSERT INTO social_groups (id, name, created_by, created_at) VALUES (?, ?, ?, ?)').run(id, name, viewer, now);
      for (const pid of [viewer, ...memberPids]) {
        this.db.prepare('INSERT INTO social_group_members (group_id, pid, joined_at, read_at) VALUES (?, ?, ?, ?)').run(id, pid, now, now);
      }
      return { result: 'ok', conversation: this.groupConversation(viewer, id, name, now) };
    });
  }

  updateGroup(viewer: string, groupId: string, patch: { name?: string; add?: string[]; remove?: string[] }, now: number): UpdateGroupOutcome {
    return this.db.transaction((): UpdateGroupOutcome => {
      if (!this.isMember(viewer, groupId)) return { result: 'unknown' };
      const group = this.db.prepare('SELECT name, created_by FROM social_groups WHERE id = ?').get(groupId);
      if (group === undefined) return { result: 'unknown' };
      if (String(group.created_by) !== viewer) return { result: 'owner_only' };
      if (patch.add?.includes(viewer) || patch.remove?.includes(viewer)) return { result: 'self' };
      const toAdd = (patch.add ?? []).filter((pid) => !this.isMember(pid, groupId));
      const refusal = this.inviteRefusal(viewer, toAdd);
      if (refusal !== undefined) return refusal;
      const toRemove = (patch.remove ?? []).filter((pid) => this.isMember(pid, groupId));
      if (this.memberCount(groupId) + toAdd.length - toRemove.length > MAX_GROUP_MEMBERS) return { result: 'full' };
      if (patch.name !== undefined) this.db.prepare('UPDATE social_groups SET name = ? WHERE id = ?').run(patch.name, groupId);
      for (const pid of toRemove) this.db.prepare('DELETE FROM social_group_members WHERE group_id = ? AND pid = ?').run(groupId, pid);
      for (const pid of toAdd) {
        this.db.prepare('INSERT INTO social_group_members (group_id, pid, joined_at, read_at) VALUES (?, ?, ?, ?)').run(groupId, pid, now, now);
      }
      const name = patch.name ?? String(group.name);
      return { result: 'ok', conversation: this.groupConversation(viewer, groupId, name, now) };
    });
  }

  leaveGroup(viewer: string, groupId: string): boolean {
    return this.db.transaction(() => {
      if (!this.isMember(viewer, groupId)) return false;
      this.db.prepare('DELETE FROM social_group_members WHERE group_id = ? AND pid = ?').run(groupId, viewer);
      settleGroupAfterLeave(this.db, groupId, viewer);
      return true;
    });
  }

  private retryAfter(sql: string, pid: string, limit: number, now: number): number | undefined {
    const row = this.db.prepare(sql).get(pid, now - WRITE_WINDOW_MS);
    if (Number(row?.n ?? 0) < limit) return undefined;
    const oldest = Number(row?.oldest ?? now);
    return Math.max(1, Math.ceil((oldest + WRITE_WINDOW_MS - now) / 1000));
  }

  notesOf(viewerPid: string, media: MediaRef): NoteView[] {
    const key = mediaKey(media);
    const rows = this.db
      .prepare(
        `SELECT n.id, n.pos, n.kind, n.body, n.created_at, p.pid, p.handle_name, p.handle_tag, p.avatar_color, p.avatar
           FROM notes n JOIN profiles p ON p.pid = n.author_pid
          WHERE n.type = ? AND n.tmdb_id = ? AND n.season = ? AND n.episode = ?
            AND (n.author_pid = ?
              OR n.author_pid IN (SELECT CASE WHEN f.low_pid = ? THEN f.high_pid ELSE f.low_pid END
                                    FROM profile_friendships f
                                   WHERE f.status = 'accepted' AND (f.low_pid = ? OR f.high_pid = ?))
              OR n.author_pid IN (SELECT h.pid FROM profiles h
                                   WHERE h.account_id = (SELECT a.account_id FROM profiles a WHERE a.pid = ?) AND h.is_kid = 0 AND h.pid IS NOT NULL))
          ORDER BY n.pos, n.created_at, n.rowid
          LIMIT ?`,
      )
      .all(key.type, key.tmdbId, key.season, key.episode, viewerPid, viewerPid, viewerPid, viewerPid, viewerPid, MAX_NOTES_PER_MEDIA) as unknown as NoteRow[];
    return rows.map((row) => noteOf(row));
  }

  addNote(authorPid: string, media: MediaRef, pos: number, kind: 'text' | 'emoji', body: string, now: number): AddNoteOutcome {
    return this.db.transaction((): AddNoteOutcome => {
      const author = this.card(authorPid);
      if (author === undefined) return { result: 'unknown' };
      this.db.prepare('DELETE FROM note_creations WHERE created_at <= ?').run(now - WRITE_WINDOW_MS);
      const retryAfterSec = this.retryAfter(SENT_NOTES_SQL, authorPid, NOTES_PER_MINUTE, now);
      if (retryAfterSec !== undefined) return { result: 'limit_reached', retryAfterSec };
      const id = randomUUID();
      const key = mediaKey(media);
      this.db.prepare('INSERT INTO note_creations (author_pid, created_at) VALUES (?, ?)').run(authorPid, now);
      this.db
        .prepare(
          'INSERT INTO notes (id, author_pid, type, tmdb_id, season, episode, pos, kind, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(id, authorPid, key.type, key.tmdbId, key.season, key.episode, pos, kind, body, now);
      const { friends, household } = this.audience(authorPid);
      const note: NoteView = {
        id,
        author: { pid: author.pid, handle: author.handle, avatarColor: author.avatarColor, ...(author.avatar === undefined ? {} : { avatar: author.avatar }) },
        pos,
        kind,
        body,
        createdAt: now,
      };
      const activity = this.insertActivity(authorPid, 'noted', media, {}, now);
      return activity === undefined
        ? { result: 'ok', note, audience: [...friends, ...household] }
        : { result: 'ok', note, audience: [...friends, ...household], activity };
    });
  }

  updateNote(authorPid: string, noteId: string, kind: 'text' | 'emoji', body: string): UpdateNoteOutcome {
    return this.db.transaction((): UpdateNoteOutcome => {
      const changed = Number(
        this.db.prepare('UPDATE notes SET kind = ?, body = ? WHERE id = ? AND author_pid = ?').run(kind, body, noteId, authorPid).changes,
      );
      if (changed !== 1) return { result: 'not_found' };
      const row = this.db
        .prepare(
          `SELECT n.id, n.pos, n.kind, n.body, n.created_at, n.type, n.tmdb_id, n.season, n.episode, p.pid, p.handle_name, p.handle_tag, p.avatar_color, p.avatar
             FROM notes n JOIN profiles p ON p.pid = n.author_pid
            WHERE n.id = ?`,
        )
        .get(noteId) as unknown as NoteRow & NoteKeyRow;
      const { friends, household } = this.audience(authorPid);
      return { result: 'ok', note: noteOf(row), media: mediaOfNote(row), audience: [...friends, ...household] };
    });
  }

  removeNote(authorPid: string, noteId: string): { media: MediaRef; audience: string[] } | undefined {
    return this.db.transaction((): { media: MediaRef; audience: string[] } | undefined => {
      const row = this.db
        .prepare('SELECT type, tmdb_id, season, episode FROM notes WHERE id = ? AND author_pid = ?')
        .get(noteId, authorPid) as unknown as NoteKeyRow | undefined;
      if (row === undefined) return undefined;
      this.db.prepare('DELETE FROM notes WHERE id = ? AND author_pid = ?').run(noteId, authorPid);
      const { friends, household } = this.audience(authorPid);
      return { media: mediaOfNote(row), audience: [...friends, ...household] };
    });
  }

  friendNotes(viewerPid: string, targetPid: string, before: number | undefined, limit: number): FriendNotesOutcome {
    const relation = this.relationOf(viewerPid, targetPid);
    if (relation === undefined) return { result: 'unknown' };
    if (relation === 'friend' && !this.prefsOf(targetPid).historyVisible) return { result: 'hidden' };
    const guarded = targetPid !== viewerPid && this.prefsOf(viewerPid).antiSpoiler;
    const cursor = before === undefined ? '' : 'AND n.created_at < ?';
    const params = before === undefined ? [targetPid, limit] : [targetPid, before, limit];
    const rows = this.db
      .prepare(
        `SELECT n.id, n.type, n.tmdb_id, n.season, n.episode, n.pos, n.kind, n.body, n.created_at, p.pid, p.handle_name, p.handle_tag, p.avatar_color, p.avatar
           FROM notes n JOIN profiles p ON p.pid = n.author_pid
          WHERE n.author_pid = ? ${cursor}
          ORDER BY n.created_at DESC, n.rowid DESC
          LIMIT ?`,
      )
      .all(...params) as unknown as FriendNoteRow[];
    const seen = new Map<string, SeenRow>();
    const notes = rows.map((row): FriendNoteView => {
      const note: FriendNoteView = { ...noteOf(row), media: mediaOfNote(row) };
      return guarded && this.spoilerHides(viewerPid, row, seen) ? { ...note, body: '', hidden: true } : note;
    });
    return { result: 'ok', notes };
  }

  private spoilerHides(viewerPid: string, row: FriendNoteRow, seen: Map<string, SeenRow>): boolean {
    const key = `${row.type}|${row.tmdb_id}|${row.season}|${row.episode}`;
    let progress = seen.get(key);
    if (progress === undefined) {
      progress = this.db
        .prepare(
          `SELECT COUNT(*) AS n, MAX(pg.finished) AS finished, MAX(pg.position_sec) AS position
             FROM progress pg JOIN profiles p ON p.id = pg.profile_id
            WHERE p.pid = ? AND p.is_kid = 0 AND pg.type = ? AND pg.tmdb_id = ? AND pg.season = ? AND pg.episode = ?`,
        )
        .get(viewerPid, row.type, row.tmdb_id, row.season, row.episode) as unknown as SeenRow;
      seen.set(key, progress);
    }
    if (Number(progress.n) === 0) return true;
    if (Number(progress.finished) === 1) return false;
    return Number(progress.position) < Number(row.pos) - 1;
  }

  recordActivity(pid: string, kind: ActivityKind, media: MediaRef, options: ActivityOptions, now: number): ActivityItem | undefined {
    return this.db.transaction(() => this.insertActivity(pid, kind, media, options, now));
  }

  activityFeed(viewerPid: string, before: number | undefined, limit: number): ActivityItem[] {
    const audience = activityAudienceFilter(viewerPid);
    const rows = this.db
      .prepare(
        `SELECT ${ACTIVITY_COLUMNS} FROM activity a
           JOIN profiles p ON p.pid = a.pid
           LEFT JOIN profile_presence pr ON pr.profile_pid = a.pid
          WHERE ${audience.sql} AND a.at < ?
          ORDER BY a.at DESC, a.id DESC
          LIMIT ?`,
      )
      .all(...audience.params, before ?? Number.MAX_SAFE_INTEGER, limit) as unknown as ActivityRow[];
    return rows.map((row) => activityOf(row));
  }

  notesHeatmap(viewerPid: string, media: MediaRef, buckets: number): number[] {
    const key = mediaKey(media);
    const audience = this.noteAudience(viewerPid);
    const positions = (
      this.db
        .prepare(`SELECT n.pos FROM notes n WHERE n.type = ? AND n.tmdb_id = ? AND n.season = ? AND n.episode = ? AND ${audience.sql}`)
        .all(key.type, key.tmdbId, key.season, key.episode, ...audience.params) as { pos: number }[]
    ).map((row) => Number(row.pos));
    const known = this.db
      .prepare(
        `SELECT MAX(pg.duration_sec) AS d FROM progress pg JOIN profiles p ON p.id = pg.profile_id
          WHERE p.pid = ? AND pg.type = ? AND pg.tmdb_id = ? AND pg.season = ? AND pg.episode = ?`,
      )
      .get(viewerPid, key.type, key.tmdbId, key.season, key.episode);
    const ownDuration = Number(known?.d ?? 0);
    const duration = ownDuration > 0 ? ownDuration : positions.reduce((max, pos) => Math.max(max, pos), 0);
    return heatmapBuckets(positions, duration, buckets);
  }

  missedSince(viewerPid: string, since: number, media: MediaRef | undefined): MissedSummary {
    const peers = new Map(this.peersOf(viewerPid).map((peer) => [peer.pid, peer]));
    const counts = this.db
      .prepare('SELECT from_pid AS pid, COUNT(*) AS n FROM messages WHERE to_pid = ? AND created_at > ? GROUP BY from_pid')
      .all(viewerPid, since) as { pid: string; n: number }[];
    const byFriend = counts
      .flatMap((row) => {
        const peer = peers.get(row.pid);
        return peer === undefined ? [] : [{ pid: peer.pid, handle: peer.handle, count: Number(row.n) }];
      })
      .sort((a, b) => b.count - a.count || a.handle.full.localeCompare(b.handle.full));
    const messages = byFriend.reduce((sum, friend) => sum + friend.count, 0);
    return { messages, byFriend, notes: media === undefined ? [] : this.missedNotes(viewerPid, since, media) };
  }

  private noteAudience(viewerPid: string): { sql: string; params: string[] } {
    const peers = peerPidsFilter('n.author_pid', viewerPid);
    return { sql: `(n.author_pid = ? OR ${peers.sql})`, params: [viewerPid, ...peers.params] };
  }

  private missedNotes(viewerPid: string, since: number, media: MediaRef): NoteView[] {
    const key = mediaKey(media);
    const peers = peerPidsFilter('n.author_pid', viewerPid);
    const rows = this.db
      .prepare(
        `SELECT n.id, n.pos, n.kind, n.body, n.created_at, p.pid, p.handle_name, p.handle_tag, p.avatar_color, p.avatar
           FROM notes n JOIN profiles p ON p.pid = n.author_pid
          WHERE n.type = ? AND n.tmdb_id = ? AND n.season = ? AND n.episode = ? AND n.created_at > ? AND ${peers.sql}
          ORDER BY n.created_at, n.rowid
          LIMIT ?`,
      )
      .all(key.type, key.tmdbId, key.season, key.episode, since, ...peers.params, MAX_NOTES_PER_MEDIA) as unknown as NoteRow[];
    return rows.map((row) => noteOf(row));
  }

  private indexedTitleOf(media: MediaRef): string | undefined {
    const row = this.db.prepare('SELECT title FROM meta_index WHERE type = ? AND tmdb_id = ?').get(media.type, media.tmdbId) as
      | { title: string }
      | undefined;
    return row === undefined || row.title === '' ? undefined : row.title;
  }

  private libraryTitleOf(pid: string, media: MediaRef): { title: string; poster: string | null } | undefined {
    const row = this.db
      .prepare(
        `SELECT li.title, li.poster FROM library_items li JOIN profiles p ON p.id = li.profile_id
          WHERE p.pid = ? AND li.type = ? AND li.tmdb_id = ? AND li.removed = 0
          ORDER BY li.added_at DESC LIMIT 1`,
      )
      .get(pid, media.type, media.tmdbId) as { title: string; poster: string | null } | undefined;
    return row === undefined ? undefined : { title: row.title, poster: row.poster };
  }

  private insertActivity(pid: string, kind: ActivityKind, media: MediaRef, options: ActivityOptions, now: number): ActivityItem | undefined {
    const author = this.card(pid);
    if (author === undefined) return undefined;
    if (options.rating !== undefined && !isActivityRating(options.rating)) return undefined;
    const ref = normalizeMedia(media);
    const known = this.libraryTitleOf(pid, ref);
    const indexed = options.title !== undefined || known !== undefined ? undefined : this.indexedTitleOf(ref);
    const row: ActivityRow = {
      id: randomUUID(),
      pid,
      kind,
      type: ref.type,
      tmdb_id: ref.tmdbId,
      season: ref.type === 'series' ? (ref.season ?? null) : null,
      episode: ref.type === 'series' ? (ref.episode ?? null) : null,
      title: options.title ?? known?.title ?? indexed ?? '',
      poster: options.poster ?? known?.poster ?? null,
      rating: options.rating ?? null,
      at: now,
      handle_name: author.handle.name,
      handle_tag: author.handle.tag,
      avatar_color: author.avatarColor,
      avatar: author.avatar ?? null,
    };
    const inserted = this.db
      .prepare(
        `INSERT INTO activity (id, pid, kind, type, tmdb_id, season, episode, title, poster, rating, day, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (pid, kind, type, tmdb_id, day) DO NOTHING`,
      )
      .run(row.id, row.pid, row.kind, row.type, row.tmdb_id, row.season, row.episode, row.title, row.poster, row.rating, utcDay(now), now);
    return Number(inserted.changes) === 1 ? activityOf(row) : undefined;
  }
}
