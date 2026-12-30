export const DEFAULT_MAX_PARTICIPANTS = 20;
export const MIN_PARTICIPANTS = 2;
export const MAX_PARTICIPANTS_LIMIT = 20;
export const MAX_ROOMS_PER_HOST = 3;
export const ROOM_MAX_AGE_MS = 12 * 3600_000;
export const EMPTY_ROOM_TTL_MS = 10 * 60_000;
export const HOST_GRACE_MS = 60_000;
export const CHAT_MAX_CHARS = 500;
export const CHAT_HISTORY = 50;
export const MAX_REPORTS = 50;
export const MAX_FRAME_BYTES = 4096;
export const TICKET_TTL_MS = 60_000;
export const GUEST_SESSION_MS = 12 * 3600_000;
export const MAX_GUESTS = 4;
export const GUEST_NAME_MAX = 24;
export const PARTY_RESUME_AHEAD_SEC = 10;
export const PARTY_WAIT_MAX_MS = 45_000;
export const RTC_MAX_DATA_BYTES = 16 * 1024;
export const RTC_MAX_FRAME_CHARS = 64 * 1024;
export const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '👏', '🔥', '🎉', '😱', '🤯', '😭', '🥹', '😍', '🙌', '💀', '🍿'];
export const PREP_STATUSES = ['searching', 'ready', 'buffering'];
export const CONTROL_MODES = ['all', 'host'];
export const WAIT_LATE_MODES = ['off', '10s', 'always'];
export const REACTION_MODES = ['float', 'discreet', 'off'];
export const DEFAULT_SETTINGS = { control: 'all', waitLate: 'always', reactions: 'float' };
export const WAIT_LATE_MS = { off: 0, '10s': 10_000, always: PARTY_WAIT_MAX_MS };
export const QUALITY_MAX = 40;
export const COUNTDOWN_MIN_SEC = 1;
export const COUNTDOWN_MAX_SEC = 10;
export const COUNTDOWN_DEFAULT_SEC = 5;
export const VOTE_MIN_OPTIONS = 2;
export const VOTE_MAX_OPTIONS = 6;
export const VOTE_TITLE_MAX = 200;
export const EVENT_KINDS = ['pause', 'play', 'seek', 'join', 'leave'];
export const CLOSE = {
    ended: 4000,
    expired: 4001,
    kicked: 4003,
    banned: 4004,
    rateLimited: 4008,
    replaced: 4009,
    full: 4010,
    nameTaken: 4011,
    nameChanged: 4012,
};
export const INVITES_PER_WINDOW = 10;
export const ENTRIES_PER_WINDOW = 30;
export const ENTRY_WINDOW_MS = 10 * 60_000;
export const RESERVATION_MS = 2 * 60_000;
export const INVITE_WINDOW_MS = 10 * 60_000;
export const GUEST_NAMES_MAX = 200;
