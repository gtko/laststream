import { SOCIAL, social, withQuery } from './socialHttp';
import { call, type MediaKind } from './userApi';
import type {
  ActivityItem, ConversationV3, CustomStatus, FriendV3, GroupConversation, Handle, ListDetail, ListSummary, MessageKind,
  MessageV3, MissedSummary, MomentRef, MyShareLink, NotifyPrefs, Poll, PartyRef, ProfileBanner, ProfileFavorite,
  Reaction, ShareLinkCreated, ShareLinkView, SocialPrefs, SocialProfile, TitleRef,
  HomeProgressResponse, HomeRecommendationsResponse, HomeWatchingResponse, RecommendationInput,
  CreateEveningBody, Evening, EveningPage, EveningResponse, UpdateEveningBody,
} from '@laststream/protocol/social';

export type {
  ActivityItem, ConversationV3, FriendV3, GroupConversation, ListDetail, ListSummary, MessageV3, MissedSummary, MyShareLink, PartyInviteSender, Poll, PlaybackSocial, Reaction,
  ShareLinkCreated, ShareLinkView, SocialPrefs, SocialProfile,
  HomeProgressResponse, HomeRecommendationsResponse, HomeWatchingResponse, RecommendationInput,
  CreateEveningBody, Evening, EveningEvent, EveningPage, EveningResponse, UpdateEveningBody,
} from '@laststream/protocol/social';

export type ProfilePatch = {
  name?: string; avatarColor?: string; bio?: string | null; customStatus?: CustomStatus | null;
  banner?: ProfileBanner | null; favorites?: ProfileFavorite[];
};
export type TagResult = { handle: Handle; tagChangeableAt?: number };

export type PrefsPatch = Partial<Omit<SocialPrefs, 'notify'>> & { notify?: Partial<NotifyPrefs> };
export const DEFAULT_PREFS: SocialPrefs = {
  activityVisibility: 'friends', watchWith: 'ask', libraryVisibility: 'friends', messagesFrom: 'friends',
  historyVisible: true, antiSpoiler: true, playbackSocial: 'all',
  notify: { messages: true, requests: true, parties: true, friendStarts: false, vibrate: false, sound: false },
};

export type RelationPatch = { favorite?: boolean; nickname?: string | null; muted?: boolean; hideActivity?: boolean };
export type BlockedPerson = { pid: string; handle: Handle };
type ReportReason = 'spam' | 'harassment' | 'other';
export type ReportInput = { pid: string; reason: ReportReason; details?: string };
export type JoinAnswer = { accept: boolean; partyId?: string };

export type NewMessage = {
  kind: Exclude<MessageKind, 'party'>; body?: string;
  title?: TitleRef; moment?: MomentRef; party?: PartyRef;
  poll?: { question: string; options: string[] }; replyTo?: string;
};
type ShareTarget = { pid: string } | { group: string };
export type ShareInput = { to: ShareTarget[]; kind: 'title' | 'moment'; title?: TitleRef; moment?: MomentRef; body?: string };
export type ShareLinkInput = { type: MediaKind; tmdbId: number; pos?: number; end?: number; withInvite: boolean; note?: string };
export type ListItemInput = { type: MediaKind; tmdbId: number; title: string; poster?: string };

export type MediaQuery = { type: MediaKind; tmdbId: number; season?: number; episode?: number };

const enc = encodeURIComponent;

const mediaParams = (q: MediaQuery) => ({ type: q.type, tmdbId: q.tmdbId, season: q.season, episode: q.episode });

export const getProfile = () => social<SocialProfile>('GET', '/profile');
export const updateProfile = (patch: ProfilePatch) => social<SocialProfile>('PUT', '/profile', patch);
export const rerollTag = () => social<SocialProfile>('POST', '/profile/tag');
export const getFriendProfile = (pid: string) => social<SocialProfile>('GET', `/friends/${enc(pid)}/profile`);

export const getPrefs = () => social<SocialPrefs>('GET', '/prefs');
export const updatePrefs = (patch: PrefsPatch) => social<SocialPrefs>('PUT', '/prefs', patch);
export const updateRelation = (pid: string, patch: RelationPatch) => social<FriendV3>('PUT', `/friends/${enc(pid)}/relation`, patch);
export const getBlocks = () => social<{ blocked: BlockedPerson[] }>('GET', '/blocks');
export const blockUser = (pid: string) => social<void>('POST', `/blocks/${enc(pid)}`);
export const unblockUser = (pid: string) => social<void>('DELETE', `/blocks/${enc(pid)}`);
export const reportUser = (input: ReportInput) => social<void>('POST', '/reports', input);
export const requestJoin = (pid: string) => social<void>('POST', `/friends/${enc(pid)}/join-request`);
export const answerJoin = (pid: string, answer: JoinAnswer) => social<void>('POST', `/join-requests/${enc(pid)}`, answer);

export const listConversations = () => social<{ conversations: ConversationV3[] }>('GET', '/conversations');
export const getConvMessages = (conv: string, o: { before?: number; limit?: number } = {}) =>
  social<{ messages: MessageV3[] }>('GET', withQuery(`/conv/${enc(conv)}/messages`, { before: o.before, limit: o.limit }));
export const sendConvMessage = (conv: string, m: NewMessage) => social<{ message: MessageV3 }>('POST', `/conv/${enc(conv)}/messages`, m);
export const markConvRead = (conv: string) => social<void>('PUT', `/conv/${enc(conv)}/read`);
export const toggleReaction = (conv: string, id: string, emoji: string) =>
  social<{ reactions: Reaction[] }>('POST', `/conv/${enc(conv)}/messages/${enc(id)}/reactions`, { emoji });
export const votePoll = (conv: string, pollId: string, optionId: string) =>
  social<{ poll: Poll }>('POST', `/conv/${enc(conv)}/polls/${enc(pollId)}/vote`, { optionId });
export const sendTyping = (conv: string) => social<void>('POST', `/conv/${enc(conv)}/typing`);

export const createGroup = (input: { name: string; members: string[] }) => social<ConversationV3>('POST', '/groups', input);
export const updateGroup = (id: string, patch: { name?: string; add?: string[]; remove?: string[] }) =>
  social<GroupConversation>('PUT', `/groups/${enc(id)}`, patch);
export const leaveGroup = (id: string) => social<void>('DELETE', `/groups/${enc(id)}/me`);

export const shareTo = (input: ShareInput) => social<{ messages: MessageV3[] }>('POST', '/share', input);
export const createShareLink = (input: ShareLinkInput) => social<ShareLinkCreated>('POST', '/share-links', input);
export const getShareLink = (code: string) => call<ShareLinkView>(`${SOCIAL}/share-links/${enc(code)}`, { anonymous: true });
export const getMyShareLinks = () => social<{ links: MyShareLink[] }>('GET', '/share-links');
export const revokeShareLink = (code: string) => social<void>('DELETE', `/share-links/${enc(code)}`);

export const getLists = () => social<{ lists: ListSummary[] }>('GET', '/lists');
export const createList = (input: { name: string; members: string[] }) => social<ListSummary>('POST', '/lists', input);
export const getList = (id: string) => social<ListDetail>('GET', `/lists/${enc(id)}`);
export const addListItem = (id: string, item: ListItemInput) => social<void>('POST', `/lists/${enc(id)}/items`, item);
export const removeListItem = (id: string, type: MediaKind, tmdbId: number) =>
  social<void>('DELETE', `/lists/${enc(id)}/items/${type}/${tmdbId}`);
export const updateList = (id: string, patch: { name?: string; add?: string[]; remove?: string[] }) =>
  social<ListDetail>('PUT', `/lists/${enc(id)}`, patch);

export const getActivity = (o: { before?: number; limit?: number } = {}) =>
  social<{ items: ActivityItem[] }>('GET', withQuery('/activity', { before: o.before, limit: o.limit }));
export const getHeatmap = (q: MediaQuery & { buckets?: number }) =>
  social<{ buckets: number[] }>('GET', withQuery('/notes/heatmap', { ...mediaParams(q), buckets: q.buckets ?? 60 }));
export const getMissed = (q: MediaQuery & { since: number }) =>
  social<MissedSummary>('GET', withQuery('/missed', { since: q.since, ...mediaParams(q) }));

const HOME_PROGRESS_BATCH = 20;
const HOME_PROGRESS_CONCURRENCY = 3;
const TMDB_ID_MAX = 999_999_999;
export type HomeTitleRef = { type: MediaKind; tmdbId: number };

const mapPool = async <T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> => {
  const out: R[] = new Array(items.length);
  let next = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i] as T);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
};

export const homeWatching = (limit?: number) => social<HomeWatchingResponse>('GET', withQuery('/home/watching', { limit }));

export const homeProgress = async (titles: HomeTitleRef[]): Promise<HomeProgressResponse> => {
  const seen = new Set<string>();
  const valid: HomeTitleRef[] = [];
  for (const t of titles) {
    if (!Number.isInteger(t.tmdbId) || t.tmdbId < 1 || t.tmdbId > TMDB_ID_MAX) continue;
    const key = `${t.type}:${t.tmdbId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    valid.push(t);
  }
  const batches: HomeTitleRef[][] = [];
  for (let i = 0; i < valid.length; i += HOME_PROGRESS_BATCH) batches.push(valid.slice(i, i + HOME_PROGRESS_BATCH));
  const pages = await mapPool(batches, HOME_PROGRESS_CONCURRENCY, (b) =>
    social<HomeProgressResponse>('GET', withQuery('/home/progress', { titles: b.map((t) => `${t.type}:${t.tmdbId}`).join(',') })));
  return { items: pages.flatMap((p) => p.items) };
};

export const homeRecommendations = (o: { before?: number; limit?: number } = {}) =>
  social<HomeRecommendationsResponse>('GET', withQuery('/home/recommendations', { before: o.before, limit: o.limit }));
export const recommend = (input: RecommendationInput) => social<void>('PUT', '/recommendations', input);
export const unrecommend = (type: MediaKind, tmdbId: number) => social<void>('DELETE', `/recommendations/${type}/${tmdbId}`);

export type EveningScope = 'upcoming' | 'past' | 'invites';
export type EveningSpan = 'occurrence' | 'series';
const eveningPath = (id: string, tail = ''): string => `/evenings/${encodeURIComponent(id)}${tail}`;

export const listEvenings = (scope: EveningScope, o: { cursor?: string; limit?: number } = {}) =>
  social<EveningPage>('GET', withQuery('/evenings', { scope, cursor: o.cursor, limit: o.limit }));
export const getEvening = (id: string) => social<Evening>('GET', eveningPath(id));
export const createEvening = (body: CreateEveningBody) => social<Evening>('POST', '/evenings', body);
export const updateEvening = (id: string, body: UpdateEveningBody) => social<void>('PATCH', eveningPath(id), body);
export const cancelEvening = (id: string, scope: EveningSpan = 'occurrence') => social<void>('DELETE', withQuery(eveningPath(id), { scope }));
export const inviteToEvening = (id: string, pids: string[]) => social<void>('POST', eveningPath(id, '/guests'), { pids });
export const removeEveningGuest = (id: string, pid: string) => social<void>('DELETE', eveningPath(id, `/guests/${encodeURIComponent(pid)}`));
export const respondToEvening = (id: string, response: Exclude<EveningResponse, 'pending'>) => social<void>('PUT', eveningPath(id, '/response'), { response });
export const leaveEvening = (id: string, scope: EveningSpan = 'occurrence') => social<void>('POST', eveningPath(id, '/leave'), { scope });
export const stopEveningSeries = (id: string) => social<void>('POST', eveningPath(id, '/stop'));
export const openEvening = (id: string) => social<Evening>('POST', eveningPath(id, '/open'));
