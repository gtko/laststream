import type { RoomInfo } from './party.js';
export type MediaKind = 'movie' | 'series';
export type Status = 'online' | 'away' | 'dnd' | 'invisible';
export type SeenStatus = 'online' | 'away' | 'dnd' | 'offline';
export interface Handle {
    name: string;
    tag: string;
    full: string;
}
export interface CustomStatus {
    emoji?: string;
    text?: string;
    expiresAt?: number;
}
export interface Watching {
    type: MediaKind;
    tmdbId: number;
    imdbId?: string;
    title: string;
    season?: number;
    episode?: number;
    poster?: string;
    pos?: number;
    duration?: number;
    paused: boolean;
    at?: number;
    movedAt?: number;
}
export interface FriendView {
    pid: string;
    handle: Handle;
    avatarColor: string;
    avatar?: string;
    customStatus?: CustomStatus;
    status: SeenStatus;
    watching?: Watching;
    lastSeen?: number;
    household: boolean;
    favorite: boolean;
    nickname?: string;
    muted: boolean;
    hideActivity?: boolean;
}
export type FriendV3 = FriendView;
export type PartyInviteSender = Pick<FriendView, 'pid' | 'handle' | 'avatarColor' | 'avatar'>;
export type HomeFriend = Pick<FriendView, 'pid' | 'handle' | 'avatarColor' | 'avatar' | 'nickname'>;
export interface HomeMedia {
    type: MediaKind;
    tmdbId: number;
    title?: string;
    poster?: string;
    season?: number;
    episode?: number;
}
export interface HomeWatchingItem {
    friend: HomeFriend;
    media: HomeMedia;
    pos: number;
    duration?: number;
    finished: boolean;
    live: boolean;
    updatedAt: number;
}
export interface HomeWatchingResponse {
    items: HomeWatchingItem[];
}
export interface HomeTitleProgress {
    friend: HomeFriend;
    type: MediaKind;
    tmdbId: number;
    season?: number;
    episode?: number;
    pos: number;
    duration?: number;
    finished: boolean;
    updatedAt: number;
}
export interface HomeProgressResponse {
    items: HomeTitleProgress[];
}
export interface HomeRecommendation {
    friend: HomeFriend;
    media: HomeMedia;
    word: string;
    createdAt: number;
}
export interface HomeRecommendationsResponse {
    items: HomeRecommendation[];
    next?: number;
}
export interface RecommendationInput {
    type: MediaKind;
    tmdbId: number;
    title: string;
    poster?: string;
    word: string;
}
export interface FriendRequest {
    pid: string;
    handle: Handle;
    avatarColor: string;
    avatar?: string;
    createdAt: number;
}
export interface FriendsResponse {
    friends: FriendView[];
    household: FriendView[];
    incoming: FriendRequest[];
    outgoing: FriendRequest[];
}
export type RequestOutcome = {
    request: FriendRequest;
} | {
    friend: FriendView;
};
export interface SocialMe {
    pid: string;
    handle: Handle;
    status: Status;
    avatarColor: string;
    avatar?: string;
}
export interface LibraryItem {
    type: MediaKind;
    tmdbId: number | null;
    imdbId: string | null;
    title: string;
    poster: string | null;
    addedAt: string;
}
export interface FriendLibrary {
    items: LibraryItem[];
    total: number;
    limit: number;
    offset: number;
}
export interface HistoryItem {
    type: MediaKind;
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
export interface MediaRef {
    type: MediaKind;
    tmdbId: number;
    season?: number;
    episode?: number;
}
export interface MessageContext extends MediaRef {
    pos?: number;
}
export type MessageKind = 'text' | 'title' | 'moment' | 'party' | 'poll';
export interface TitleRef {
    type: MediaKind;
    tmdbId: number;
    title: string;
    poster?: string;
    year?: number;
    rating?: number;
}
export interface MomentRef {
    type: MediaKind;
    tmdbId: number;
    season?: number;
    episode?: number;
    title: string;
    pos: number;
    end?: number;
    still?: string;
}
export interface PartyRef {
    partyId: string;
    title: string;
}
export interface Reaction {
    emoji: string;
    count: number;
    mine: boolean;
}
export interface PollOption {
    id: string;
    label: string;
    votes: number;
    mine: boolean;
}
export interface Poll {
    id: string;
    question: string;
    options: PollOption[];
    closed: boolean;
}
export interface Message {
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
    poll?: Poll;
    reactions: Reaction[];
    replyTo?: string;
    createdAt: number;
    readAt?: number;
}
export type MessageV3 = Message;
export interface GroupInfo {
    id: string;
    name: string;
    ownerPid: string;
    members: FriendView[];
}
interface ConversationBase {
    conv: string;
    last?: Message;
    unread: number;
}
export interface Conversation extends ConversationBase {
    pid: string;
    handle: Handle;
    avatarColor: string;
}
export interface GroupConversation extends ConversationBase {
    group: GroupInfo;
}
export type ConversationV3 = Conversation | GroupConversation;
export interface NoteAuthor {
    pid: string;
    handle: Handle;
    avatarColor: string;
    avatar?: string;
}
export interface Note {
    id: string;
    author: NoteAuthor;
    pos: number;
    kind: 'text' | 'emoji';
    body: string;
    createdAt: number;
}
export interface FriendNote extends Note {
    media: MediaRef;
    hidden?: true;
}
export interface ProfileBanner {
    tmdbId: number;
    type: MediaKind;
    backdrop: string;
    title: string;
    posY?: number;
}
export interface ProfileFavorite {
    tmdbId: number;
    type: MediaKind;
    title: string;
    poster?: string;
}
export interface ProfileStats {
    hoursWatched?: number;
    notes?: number;
    friends: number;
}
export interface SocialProfile {
    pid: string;
    handle: Handle;
    avatarColor: string;
    avatar?: string;
    bio?: string;
    customStatus?: CustomStatus;
    banner?: ProfileBanner;
    favorites: ProfileFavorite[];
    stats: ProfileStats;
    friendSince?: number;
    commonTitles?: number;
    mutualFriends?: number;
    tagChangeableAt?: number;
}
export type PlaybackSocial = 'all' | 'messages' | 'cinema';
export interface NotifyPrefs {
    messages: boolean;
    requests: boolean;
    parties: boolean;
    friendStarts: boolean;
    vibrate: boolean;
    sound: boolean;
}
export interface SocialPrefs {
    activityVisibility: 'friends' | 'favorites' | 'nobody';
    watchWith: 'open' | 'ask' | 'never';
    libraryVisibility: 'friends' | 'household' | 'private';
    messagesFrom: 'friends' | 'favorites' | 'household';
    historyVisible: boolean;
    antiSpoiler: boolean;
    playbackSocial: PlaybackSocial;
    notify: NotifyPrefs;
}
export interface ShareLinkCreated {
    url: string;
    code: string;
    inviteCode?: string;
}
export interface ShareLinkView {
    type: MediaKind;
    tmdbId: number;
    title: string;
    poster?: string;
    pos?: number;
    end?: number;
    from: {
        handle: Handle;
        avatarColor: string;
    };
    note?: string;
    inviteCode?: string;
}
export interface MyShareLink {
    code: string;
    url: string;
    type: MediaKind;
    tmdbId: number;
    title: string;
    poster?: string;
    pos?: number;
    end?: number;
    note?: string;
    inviteCode?: string;
    createdAt: number;
    expiresAt: number;
    expired: boolean;
}
export interface ListItem {
    type: MediaKind;
    tmdbId: number;
    title: string;
    poster?: string;
    addedBy: string;
    addedAt: number;
}
export interface ListSummary {
    id: string;
    name: string;
    members: FriendView[];
    count: number;
}
export interface ListDetail {
    id: string;
    name: string;
    members: FriendView[];
    items: ListItem[];
}
export type ActivityKind = 'started' | 'finished' | 'rated' | 'noted' | 'favorited' | 'listed';
export interface ActivityMedia {
    type: MediaKind;
    tmdbId: number;
    title: string;
    poster?: string;
    season?: number;
    episode?: number;
}
export interface ActivityItem {
    id: string;
    pid: string;
    handle: Handle;
    avatarColor: string;
    avatar?: string;
    kind: ActivityKind;
    media: ActivityMedia;
    rating?: number;
    at: number;
}
export interface MissedSummary {
    messages: number;
    byFriend: Array<{
        pid: string;
        handle: Handle;
        count: number;
    }>;
    notes: Note[];
}
export type InviteState = 'free' | 'sent' | 'used' | 'revoked';
export interface InvitePick {
    id: string;
    type: string;
    name: string;
    poster: string;
    background: string;
}
export interface InviteDto {
    id: string;
    code: string;
    state: InviteState;
    createdAt: string;
    sentAt: string | null;
    usedAt: string | null;
    revokedAt: string | null;
    message: string | null;
    picks: InvitePick[];
    expiresAt: string | null;
    number: number;
    invitee: string | null;
}
export interface InvitesDto {
    quota: number;
    invites: InviteDto[];
}
export interface HiddenItemDto {
    key: string;
    title: string;
    poster: string;
    addedAt: number;
}
export interface HiddenPageDto {
    items: HiddenItemDto[];
    total: number;
    nextCursor: string | null;
}
export interface PartyListItem {
    id: string;
    title: string;
    poster: string | null;
    language: string | null;
    mediaType: MediaKind;
    host: string;
    participants: number;
    maxParticipants: number;
    createdAt: string;
}
export interface JoinTicket {
    ticket: string;
    expiresAt: string;
    wsPath: string;
    room: RoomInfo;
}
export interface PartyInvite {
    token: string;
    expiresAt: string;
}
export interface GuestEntry {
    sessionToken: string;
    expiresAt: string;
    name: string;
    avatar?: string;
}
export type EveningResponse = 'pending' | 'yes' | 'maybe' | 'no';
export interface EveningRecurrence {
    freq: 'weekly';
    interval: 1 | 2;
    until?: number;
}
export interface EveningGuest {
    profile: HomeFriend;
    response: EveningResponse;
    respondedAt?: number;
}
export interface Evening {
    id: string;
    seriesId?: string;
    title: string;
    startsAt: number;
    tz: string;
    host: HomeFriend;
    isHost: boolean;
    myResponse?: EveningResponse;
    guests: EveningGuest[];
    recurrence?: EveningRecurrence;
    status: 'scheduled' | 'cancelled';
    overridden: boolean;
    party?: PartyRef;
}
export interface EveningPage {
    items: Evening[];
    nextCursor: string | null;
}
export interface CreateEveningBody {
    title: string;
    startsAt: number;
    tz: string;
    guests: string[];
    recurrence?: EveningRecurrence;
}
export interface UpdateEveningBody {
    title?: string;
    startsAt?: number;
    scope: 'occurrence' | 'series';
}
export interface EveningResponseBody {
    response: Exclude<EveningResponse, 'pending'>;
}
export type EveningEvent = {
    type: 'evening_invite';
    eveningId: string;
    title: string;
    startsAt: number;
    tz: string;
    host: HomeFriend;
} | {
    type: 'evening_update';
    eveningId: string;
    change: 'updated' | 'cancelled';
} | {
    type: 'evening_response';
    eveningId: string;
    pid: string;
    response: EveningResponseBody['response'];
} | {
    type: 'evening_reminder';
    eveningId: string;
    title: string;
    startsAt: number;
    tz: string;
} | {
    type: 'evening_open';
    eveningId: string;
    party: PartyRef;
};
export {};
