export declare const DEFAULT_MAX_PARTICIPANTS = 20;
export declare const MIN_PARTICIPANTS = 2;
export declare const MAX_PARTICIPANTS_LIMIT = 20;
export declare const MAX_ROOMS_PER_HOST = 3;
export declare const ROOM_MAX_AGE_MS: number;
export declare const EMPTY_ROOM_TTL_MS: number;
export declare const HOST_GRACE_MS = 60000;
export declare const CHAT_MAX_CHARS = 500;
export declare const CHAT_HISTORY = 50;
export declare const MAX_REPORTS = 50;
export declare const MAX_FRAME_BYTES = 4096;
export declare const TICKET_TTL_MS = 60000;
export declare const GUEST_SESSION_MS: number;
export declare const MAX_GUESTS = 4;
export declare const GUEST_NAME_MAX = 24;
export declare const PARTY_RESUME_AHEAD_SEC = 10;
export declare const PARTY_WAIT_MAX_MS = 45000;
export declare const RTC_MAX_DATA_BYTES: number;
export declare const RTC_MAX_FRAME_CHARS: number;
export declare const REACTIONS: readonly ['👍', '❤️', '😂', '😮', '😢', '👏', '🔥', '🎉', '😱', '🤯', '😭', '🥹', '😍', '🙌', '💀', '🍿'];
export declare const PREP_STATUSES: readonly ['searching', 'ready', 'buffering'];
export type PrepStatus = (typeof PREP_STATUSES)[number];
export declare const CONTROL_MODES: readonly ['all', 'host'];
export type ControlMode = (typeof CONTROL_MODES)[number];
export declare const WAIT_LATE_MODES: readonly ['off', '10s', 'always'];
export type WaitLateMode = (typeof WAIT_LATE_MODES)[number];
export declare const REACTION_MODES: readonly ['float', 'discreet', 'off'];
export type ReactionMode = (typeof REACTION_MODES)[number];
export interface PartySettings {
    control: ControlMode;
    waitLate: WaitLateMode;
    reactions: ReactionMode;
}
export declare const DEFAULT_SETTINGS: PartySettings;
export declare const WAIT_LATE_MS: Record<WaitLateMode, number>;
export declare const QUALITY_MAX = 40;
export declare const COUNTDOWN_MIN_SEC = 1;
export declare const COUNTDOWN_MAX_SEC = 10;
export declare const COUNTDOWN_DEFAULT_SEC = 5;
export declare const VOTE_MIN_OPTIONS = 2;
export declare const VOTE_MAX_OPTIONS = 6;
export declare const VOTE_TITLE_MAX = 200;
export declare const EVENT_KINDS: readonly ['pause', 'play', 'seek', 'join', 'leave'];
export type EventKind = (typeof EVENT_KINDS)[number];
export declare const CLOSE: {
    readonly ended: 4000;
    readonly expired: 4001;
    readonly kicked: 4003;
    readonly banned: 4004;
    readonly rateLimited: 4008;
    readonly replaced: 4009;
    readonly full: 4010;
    readonly nameTaken: 4011;
    readonly nameChanged: 4012;
};
export declare const INVITES_PER_WINDOW = 10;
export declare const ENTRIES_PER_WINDOW = 30;
export declare const ENTRY_WINDOW_MS: number;
export declare const RESERVATION_MS: number;
export declare const INVITE_WINDOW_MS: number;
export declare const GUEST_NAMES_MAX = 200;
export type MediaType = 'movie' | 'series';
export interface PartyMedia {
    type: MediaType;
    tmdbId: number | null;
    imdbId: string | null;
    season: number | null;
    episode: number | null;
}
export interface Fingerprint {
    fileName: string | null;
    size: number | null;
    hash: string | null;
}
export interface PlaybackState {
    playing: boolean;
    pos: number;
    at: number;
    rev: number;
}
export interface ChatLine {
    id: string;
    from: string;
    text: string;
    at: number;
    pos?: number;
}
export interface PrepState {
    ready: boolean;
    quality: string | null;
    status: PrepStatus;
}
export interface VoteInput {
    type: MediaType;
    tmdbId: number;
    title: string;
}
export interface VoteOption extends VoteInput {
    id: string;
}
export interface VoteView extends VoteOption {
    votes: number;
}
export interface Participant {
    username: string;
    avatarColor: string;
    avatar?: string;
    host: boolean;
    muted: boolean;
    joinedAt: number;
    peerId: string;
    guest?: true;
    ready: boolean;
    quality: string | null;
    status: PrepStatus;
}
export interface RoomInfo {
    id: string;
    visibility: 'private' | 'public';
    title: string;
    poster: string | null;
    language: string | null;
    media: PartyMedia;
    fingerprint: Fingerprint | null;
    host: string;
    participants: number;
    maxParticipants: number;
    createdAt: number;
}
export type ClientMessage = {
    t: 'ping';
    c: number;
} | {
    t: 'sync';
} | {
    t: 'ctl';
    action: 'play' | 'pause' | 'seek' | 'sync';
    pos: number;
} | {
    t: 'episode';
    season: number;
    episode: number;
    fingerprint: Fingerprint | null;
}
 | {
    t: 'source';
    fingerprint: Fingerprint | null;
    language?: string;
}
 | {
    t: 'chat';
    text: string;
    pos: number | null;
}
 | {
    t: 'react';
    emoji: string;
    pos: number | null;
}
 | {
    t: 'settings';
    control?: ControlMode;
    waitLate?: WaitLateMode;
    reactions?: ReactionMode;
}
 | {
    t: 'ready';
    ready: boolean;
    quality: string | null;
} | {
    t: 'status';
    status: PrepStatus;
}
 | {
    t: 'start';
    countdown: number;
}
 | {
    t: 'vote_open';
    options: VoteInput[];
} | {
    t: 'vote';
    optionId: string;
} | {
    t: 'vote_close';
} | {
    t: 'report';
    messageId: string;
    reason: string | null;
} | {
    t: 'kick';
    user: string;
} | {
    t: 'mute';
    user: string;
    muted: boolean;
} | {
    t: 'transfer';
    user: string;
} | {
    t: 'end';
}
 | {
    t: 'buf';
    ready: boolean;
    ahead: number;
}
 | {
    t: 'rtc';
    to: string;
    data: Record<string, unknown>;
    bytes: number;
};
export interface RtcRelay {
    type: 'rtc';
    from: string;
    data: Record<string, unknown>;
}
export interface TurnCredentials {
    urls: string[];
    username: string;
    credential: string;
}
export type ServerMessage = {
    t: 'welcome';
    you: {
        username: string;
        host: boolean;
        muted: boolean;
        peerId: string;
    };
    room: Omit<RoomInfo, 'participants'>;
    state: PlaybackState;
    serverTime: number;
    participants: Participant[];
    chat: ChatLine[];
    settings: PartySettings;
    countdownAt: number | null;
    vote: VoteView[] | null;
    turn?: TurnCredentials;
} | {
    t: 'pong';
    c: number;
    s: number;
} | {
    t: 'state';
    state: PlaybackState;
    serverTime: number;
    by: string;
} | {
    t: 'media';
    media: PartyMedia;
    fingerprint: Fingerprint | null;
    state: PlaybackState;
    serverTime: number;
}
 | {
    t: 'source';
    fingerprint: Fingerprint | null;
    language: string;
    by: string;
} | {
    t: 'join';
    participant: Participant;
} | {
    t: 'leave';
    user: string;
} | {
    t: 'chat';
    line: ChatLine;
}
 | {
    t: 'react';
    user: string;
    by: string;
    emoji: string;
    at: number;
    pos: number | null;
}
 | {
    t: 'settings';
    settings: PartySettings;
    by: string;
}
 | {
    t: 'prep';
    user: string;
    ready: boolean;
    quality: string | null;
    status: PrepStatus;
}
 | {
    t: 'countdown';
    at: number | null;
    by: string;
}
 | {
    t: 'vote';
    options: VoteView[];
    open: boolean;
}
 | {
    t: 'event';
    kind: EventKind;
    by: string;
    pos: number;
    delta?: number;
} | {
    t: 'muted';
    user: string;
    muted: boolean;
} | {
    t: 'host';
    user: string;
} | {
    t: 'reported';
    messageId: string;
    by?: string;
    against?: string;
    text?: string;
}
 | {
    t: 'removed';
    messageId: string;
}
 | {
    t: 'wait';
    who: string[];
    since: number;
    maxMs: number;
    resumeAhead: number;
}
 | {
    t: 'link_renewed';
} | {
    t: 'error';
    code: string;
} | {
    t: 'ended';
    reason: string;
};
