import { stripInvisible } from './text.js';
import {
  COUNTDOWN_DEFAULT_SEC,
  COUNTDOWN_MAX_SEC,
  COUNTDOWN_MIN_SEC,
  CONTROL_MODES,
  MAX_FRAME_BYTES,
  PREP_STATUSES,
  QUALITY_MAX,
  REACTION_MODES,
  RTC_MAX_FRAME_CHARS,
  VOTE_MAX_OPTIONS,
  VOTE_MIN_OPTIONS,
  VOTE_TITLE_MAX,
  WAIT_LATE_MODES,
} from '@laststream/protocol/party';
import type {
  ChatLine,
  ClientMessage,
  ControlMode,
  Fingerprint,
  PartyMedia,
  PartySettings,
  PlaybackState,
  PrepState,
  ReactionMode,
  VoteInput,
  VoteOption,
  WaitLateMode,
} from '@laststream/protocol/party';

export * from '@laststream/protocol/party';

export interface RoomMeta {
  id: string;
  visibility: 'private' | 'public';
  hostId: string;
  hostName: string;
  title: string;
  poster: string | null;
  language: string | null;
  media: PartyMedia;
  fingerprint: Fingerprint | null;
  maxParticipants: number;
  createdAt: number;
  memberKeys?: 'profile';
}

export interface StoredChatLine extends ChatLine {
  fromId: string;
}

export interface ReportEntry {
  messageId: string;
  by: string;
  against: string;
  text: string;
  reason: string | null;
  at: number;
}

export interface RoomData {
  meta: RoomMeta;
  state: PlaybackState;
  muted: string[];
  banned: string[];
  hostAbsentSince: number | null;
  emptySince: number | null;
  guestNames?: Record<string, string>;
  inviteEpoch?: number;
  linkGuests?: string[];
  bannedNames?: string[];
  waiting?: string[];
  waitSince?: number | null;
  heldByWait?: boolean;
  waitTimedOut?: string[];
  settings?: PartySettings;
  prep?: Record<string, PrepState>;
  countdownAt?: number | null;
  vote?: VoteState | null;
  entryHits?: number[];
  guestReserved?: Record<string, number>;
}

export interface Identity {
  accountId: string;
  username: string;
  avatarColor: string;
  avatar?: string;
  guest?: true;
}

export interface VoteState {
  options: VoteOption[];
  choices: Record<string, string>;
}

const MAX_POS = 1_000_000;
const AHEAD_MAX_SEC = 600;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown, min: number, max: number): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : undefined;
}

export function parseFingerprint(raw: unknown): Fingerprint | null {
  if (!isRecord(raw)) return null;
  const fileName = typeof raw.fileName === 'string' && raw.fileName.trim() !== '' ? stripInvisible(raw.fileName).trim().slice(0, 260) : null;
  const size = finiteNumber(raw.size, 1, 1e13);
  const hash = typeof raw.hash === 'string' && /^[A-Za-z0-9+/=_-]{8,128}$/.test(raw.hash) ? raw.hash : null;
  if (fileName === null && size === undefined && hash === null) return null;
  return { fileName, size: size === undefined ? null : Math.trunc(size), hash };
}

const SOURCE_LANGUAGE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;
const URL_LIKE_NAME = /:\/\/|^\/\/|^www\.|^magnet:/i;

const PEER_ID = /^[A-Za-z0-9_-]{1,64}$/;

function oneOf<T extends string>(value: unknown, options: readonly T[]): T | undefined {
  return typeof value === 'string' && (options as readonly string[]).includes(value) ? (value as T) : undefined;
}

function optionalPos(value: unknown): number | null | undefined {
  if (value === undefined || value === null) return null;
  return finiteNumber(value, 0, MAX_POS);
}

function parseQuality(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return undefined;
  const clean = stripInvisible(value).trim().slice(0, QUALITY_MAX);
  return clean === '' ? null : clean;
}

function parseVoteInput(raw: unknown): VoteInput | undefined {
  if (!isRecord(raw)) return undefined;
  const type = oneOf(raw.type, ['movie', 'series'] as const);
  const tmdbId = finiteNumber(raw.tmdbId, 1, 1_000_000_000);
  const title = typeof raw.title === 'string' ? stripInvisible(raw.title).trim().slice(0, VOTE_TITLE_MAX) : '';
  if (type === undefined || tmdbId === undefined || !Number.isInteger(tmdbId) || title === '') return undefined;
  return { type, tmdbId, title };
}

export function parseClientMessage(text: string): ClientMessage | undefined {
  if (text.length > RTC_MAX_FRAME_CHARS) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(raw)) return undefined;
  if (raw.type === 'rtc') {
    if (typeof raw.to !== 'string' || !PEER_ID.test(raw.to) || !isRecord(raw.data)) return undefined;
    const bytes = new TextEncoder().encode(JSON.stringify(raw.data)).length;
    return { t: 'rtc', to: raw.to, data: raw.data, bytes };
  }
  if (text.length > MAX_FRAME_BYTES || typeof raw.t !== 'string') return undefined;
  switch (raw.t) {
    case 'ping': {
      const c = finiteNumber(raw.c, 0, 1e15);
      return c === undefined ? undefined : { t: 'ping', c };
    }
    case 'sync':
      return { t: 'sync' };
    case 'end':
      return { t: 'end' };
    case 'buf': {
      const ahead = finiteNumber(raw.ahead, 0, AHEAD_MAX_SEC);
      return typeof raw.ready === 'boolean' && ahead !== undefined ? { t: 'buf', ready: raw.ready, ahead } : undefined;
    }
    case 'ctl': {
      const pos = finiteNumber(raw.pos, 0, MAX_POS);
      if (pos === undefined || (raw.action !== 'play' && raw.action !== 'pause' && raw.action !== 'seek' && raw.action !== 'sync')) return undefined;
      return { t: 'ctl', action: raw.action, pos };
    }
    case 'episode': {
      const season = finiteNumber(raw.season, 0, 10_000);
      const episode = finiteNumber(raw.episode, 0, 10_000);
      if (season === undefined || episode === undefined || !Number.isInteger(season) || !Number.isInteger(episode)) return undefined;
      return { t: 'episode', season, episode, fingerprint: parseFingerprint(raw.fingerprint) };
    }
    case 'source': {
      const fingerprint = parseFingerprint(raw.fingerprint);
      if (fingerprint !== null && fingerprint.fileName !== null && URL_LIKE_NAME.test(fingerprint.fileName)) return undefined;
      if (raw.language === undefined || raw.language === null) return { t: 'source', fingerprint };
      return typeof raw.language === 'string' && SOURCE_LANGUAGE.test(raw.language) ? { t: 'source', fingerprint, language: raw.language } : undefined;
    }
    case 'chat': {
      const pos = optionalPos(raw.pos);
      return typeof raw.text === 'string' && pos !== undefined ? { t: 'chat', text: raw.text, pos } : undefined;
    }
    case 'react': {
      const pos = optionalPos(raw.pos);
      return typeof raw.emoji === 'string' && pos !== undefined ? { t: 'react', emoji: raw.emoji, pos } : undefined;
    }
    case 'settings': {
      const patch: { control?: ControlMode; waitLate?: WaitLateMode; reactions?: ReactionMode } = {};
      if (raw.control !== undefined) {
        const control = oneOf(raw.control, CONTROL_MODES);
        if (control === undefined) return undefined;
        patch.control = control;
      }
      if (raw.waitLate !== undefined) {
        const waitLate = oneOf(raw.waitLate, WAIT_LATE_MODES);
        if (waitLate === undefined) return undefined;
        patch.waitLate = waitLate;
      }
      if (raw.reactions !== undefined) {
        const reactions = oneOf(raw.reactions, REACTION_MODES);
        if (reactions === undefined) return undefined;
        patch.reactions = reactions;
      }
      return Object.keys(patch).length > 0 ? { t: 'settings', ...patch } : undefined;
    }
    case 'ready': {
      const quality = parseQuality(raw.quality);
      return typeof raw.ready === 'boolean' && quality !== undefined ? { t: 'ready', ready: raw.ready, quality } : undefined;
    }
    case 'status': {
      const status = oneOf(raw.status, PREP_STATUSES);
      return status === undefined ? undefined : { t: 'status', status };
    }
    case 'start': {
      if (raw.countdown === undefined) return { t: 'start', countdown: COUNTDOWN_DEFAULT_SEC };
      const countdown = finiteNumber(raw.countdown, COUNTDOWN_MIN_SEC, COUNTDOWN_MAX_SEC);
      return countdown === undefined ? undefined : { t: 'start', countdown: Math.round(countdown) };
    }
    case 'vote_open': {
      if (!Array.isArray(raw.options) || raw.options.length < VOTE_MIN_OPTIONS || raw.options.length > VOTE_MAX_OPTIONS) return undefined;
      const options: VoteInput[] = [];
      for (const item of raw.options) {
        const option = parseVoteInput(item);
        if (option === undefined) return undefined;
        options.push(option);
      }
      return { t: 'vote_open', options };
    }
    case 'vote':
      return typeof raw.optionId === 'string' && raw.optionId.length <= 16 ? { t: 'vote', optionId: raw.optionId } : undefined;
    case 'vote_close':
      return { t: 'vote_close' };
    case 'report':
      if (typeof raw.messageId !== 'string' || raw.messageId.length > 64) return undefined;
      return { t: 'report', messageId: raw.messageId, reason: typeof raw.reason === 'string' ? raw.reason.slice(0, 200) : null };
    case 'kick':
    case 'transfer':
      return typeof raw.user === 'string' && raw.user.length <= 40 ? { t: raw.t, user: raw.user } : undefined;
    case 'mute':
      return typeof raw.user === 'string' && raw.user.length <= 40 && typeof raw.muted === 'boolean' ? { t: 'mute', user: raw.user, muted: raw.muted } : undefined;
    default:
      return undefined;
  }
}
