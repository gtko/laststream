import { MAX_FRAME_BYTES } from '@laststream/protocol/party';
import type { ClientMessage, Fingerprint, ServerMessage } from '@laststream/protocol/party';
import { t as tr } from '../i18n';

export {
  COUNTDOWN_DEFAULT_SEC,
  CHAT_MAX_CHARS,
  DEFAULT_SETTINGS,
  MAX_FRAME_BYTES,
  PARTY_RESUME_AHEAD_SEC,
  PARTY_WAIT_MAX_MS,
  REACTIONS,
  VOTE_MAX_OPTIONS,
} from '@laststream/protocol/party';
export type {
  ChatLine,
  ControlMode,
  EventKind,
  PartySettings,
  PrepStatus,
  ReactionMode,
  VoteInput,
  VoteView,
  WaitLateMode,
} from '@laststream/protocol/party';

export const PARTY_BUF_AHEAD_MAX_SEC = 600;

export type You = Extract<ServerMessage, { t: 'welcome' }>['you'];

export type ServerMsg = ServerMessage;
export type ClientMsg = Exclude<ClientMessage, { t: 'rtc' }> extends infer M
  ? M extends { t: 'chat' | 'react' } ? Omit<M, 'pos'> & { pos?: number | null }
    : M extends { t: 'episode' } ? Omit<M, 'fingerprint'> & { fingerprint?: Fingerprint | null }
    : M extends { t: 'report' } ? Omit<M, 'reason'> & { reason?: string | null }
    : M
  : never;

const SERVER_TYPES = new Set(['welcome', 'pong', 'state', 'media', 'source', 'join', 'leave', 'chat', 'react', 'settings', 'prep', 'countdown', 'vote', 'event', 'muted', 'host', 'reported', 'removed', 'wait', 'link_renewed', 'error', 'ended']);

export function parseServerMessage(raw: unknown): ServerMsg | null {
  if (typeof raw !== 'string') return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null) return null;
  const t = (v as { t?: unknown }).t;
  return typeof t === 'string' && SERVER_TYPES.has(t) ? (v as ServerMsg) : null;
}

export function parseRtcFrame(raw: unknown): { from: string; data: unknown } | null {
  if (typeof raw !== 'string') return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null) return null;
  const o = v as { type?: unknown; from?: unknown; data?: unknown };
  return o.type === 'rtc' && typeof o.from === 'string' && o.data !== undefined ? { from: o.from, data: o.data } : null;
}

export function encodeClientMessage(msg: ClientMsg): string | null {
  const s = JSON.stringify(msg);
  return new TextEncoder().encode(s).length <= MAX_FRAME_BYTES ? s : null;
}

export const FINAL_CLOSE_CODES: Readonly<Record<number, 'ended' | 'expired' | 'kicked' | 'banned' | 'replaced' | 'full' | 'name_taken' | 'name_changed'>> = {
  4000: 'ended', 4001: 'expired', 4003: 'kicked', 4004: 'banned', 4009: 'replaced', 4010: 'full', 4011: 'name_taken', 4012: 'name_changed',
};

export function partyErrorText(code: string): string {
  switch (code) {
    case 'not_host': return tr('Seul l’hôte peut faire ça.');
    case 'muted': return tr('Tu as été rendu muet par l’hôte.');
    case 'rate_limited': return tr('Trop de messages : ralentis un peu.');
    case 'invalid_reaction': return tr('Réaction inconnue.');
    case 'empty_message': return tr('Message vide.');
    case 'message_not_found': return tr('Message introuvable.');
    case 'cannot_report_self': return tr('Tu ne peux pas signaler ton propre message.');
    case 'cannot_target_self': return tr('Action impossible sur toi-même.');
    case 'user_not_found': return tr('Participant introuvable.');
    case 'not_series': return tr('Ce salon ne lit pas une série.');
    case 'already_playing': return tr('La lecture a déjà démarré.');
    case 'vote_already_open': return tr('Un vote est déjà ouvert.');
    default: return '';
  }
}
