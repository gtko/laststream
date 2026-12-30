import type { Message, Note, Status } from '../data/socialV2Api';
import type { SocialState } from '../data/socialStore';
import { CHAT_MAX_CHARS } from '../party/protocol';
import type { PartyWait } from '../party/client';
import type { NativeMessage, NativeNote, NativeRoom, NativeSocial, NativeViewer } from './native';
import { RECENT_MS, REPLY_EMOJIS, SEND_FAILED, SEND_LIMIT, knownMessages, senderOf, shouldShowBubble, truncateText } from './messageBubble';
import { QUICK_EMOJIS } from './notesTimeline';
import { FAN_COUNT, MORE_EMOJIS } from './notesView';
import { friendsWatching, initialOf, type WatchMedia } from './playbackSocial';

export const NATIVE_QUICK: readonly string[] = QUICK_EMOJIS.slice(0, FAN_COUNT);
export const NATIVE_MORE: readonly string[] = [...MORE_EMOJIS, ...QUICK_EMOJIS.slice(FAN_COUNT)];
const ALLOWED_REACTIONS: ReadonlySet<string> = new Set([...NATIVE_QUICK, ...NATIVE_MORE]);

function viewerOf(id: string, name: string): NativeViewer {
  return { id, name, initial: initialOf(name) };
}

function toNativeNote(n: Note, meId: string | null | undefined, quiet: boolean): NativeNote {
  return {
    id: n.id,
    pos: n.pos,
    kind: n.kind,
    body: n.body,
    by: viewerOf(n.author.pid, n.author.handle.name),
    mine: quiet || (!!meId && n.author.pid === meId),
  };
}

export function toNativeNotes(list: readonly Note[], meId: string | null | undefined, quiet?: ReadonlySet<string>): NativeNote[] {
  return list.map((n) => toNativeNote(n, meId, !!quiet && quiet.has(n.id)));
}

export function watchingViewers(s: SocialState, media: WatchMedia | null, now: number, duration: number, room: readonly { username: string }[] | null = null): NativeViewer[] {
  return friendsWatching(s, media, now, duration, room).map((f) => viewerOf(f.pid, f.name));
}

export function roomViewers(members: readonly { username: string }[], me: string | null): NativeViewer[] {
  return members.filter((m) => m.username !== me).map((m) => viewerOf(m.username, m.username));
}

export interface NativeSocialGate {
  available: boolean;
  kid: boolean;
  status: Status;
  cinema: boolean;
  room?: boolean;
}

export const CATCHUP_DRIFT_S = 1.5;

export interface NativeRoomSource {
  participants: readonly unknown[];
  isHost: boolean;
  waiting: PartyWait | null;
}

export function nativeRoomOf(c: NativeRoomSource, drift: number | null): NativeRoom {
  const waiting = !!c.waiting && c.waiting.who.length > 0;
  const catching = drift !== null && Number.isFinite(drift) && Math.abs(drift) >= CATCHUP_DRIFT_S;
  return { members: Math.max(1, c.participants.length), host: c.isHost, sync: waiting ? 'waiting' : catching ? 'catching' : 'synced' };
}

export function nativeSocialOf(gate: NativeSocialGate, viewers: readonly NativeViewer[], room: NativeRoom | null = null): NativeSocial {
  const social = gate.available && !gate.kid && gate.status !== 'invisible' && !gate.cinema;
  const enabled = gate.room ? !gate.kid : social;
  return {
    enabled,
    quick: [...NATIVE_QUICK],
    more: [...NATIVE_MORE],
    viewers: enabled ? viewers.map((v) => ({ ...v })) : [],
    room: enabled && gate.room && room ? { ...room } : null,
  };
}

export function freshIncoming(s: SocialState, seen: Set<string>, since: number): Message[] {
  const fresh: Message[] = [];
  for (const m of knownMessages(s)) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    if (m.createdAt < since - RECENT_MS || !shouldShowBubble(m, s.me, s.status)) continue;
    fresh.push(m);
  }
  return fresh.sort((a, b) => a.createdAt - b.createdAt);
}

export function toNativeMessage(m: Message, s: SocialState): NativeMessage {
  return { id: m.id, from: viewerOf(m.from, senderOf(s, m.from).who), body: truncateText(m.body) };
}

export function reactionOf(d: unknown): { emoji: string; pos: number } | null {
  const r = (d ?? {}) as { emoji?: unknown; pos?: unknown };
  if (typeof r.emoji !== 'string' || !ALLOWED_REACTIONS.has(r.emoji)) return null;
  if (typeof r.pos !== 'number' || !Number.isFinite(r.pos)) return null;
  return { emoji: r.emoji, pos: Math.max(0, r.pos) };
}

export function replyOf(d: unknown): { messageId: string; emoji: string } | null {
  const r = (d ?? {}) as { messageId?: unknown; emoji?: unknown };
  if (typeof r.messageId !== 'string' || r.messageId === '') return null;
  if (typeof r.emoji !== 'string' || !REPLY_EMOJIS.some((x) => x.e === r.emoji)) return null;
  return { messageId: r.messageId, emoji: r.emoji };
}

export function partyReactMessageOf(d: unknown, id: string): NativeMessage | null {
  const r = (d ?? {}) as { by?: unknown; user?: unknown; emoji?: unknown };
  const by = typeof r.by === 'string' && r.by !== '' ? r.by : typeof r.user === 'string' ? r.user : '';
  if (by === '' || typeof r.emoji !== 'string' || r.emoji === '') return null;
  return { id, from: viewerOf(by, by), body: truncateText(r.emoji) };
}

export interface NativeSocialHandlers {
  react(pos: number, emoji: string): void;
  messageOf(id: string): Message | undefined;
  send(pid: string, body: string): Promise<unknown>;
  error(message: string): void;
}

export function handleNativeReact(d: unknown, h: Pick<NativeSocialHandlers, 'react'>): boolean {
  const r = reactionOf(d);
  if (!r) return false;
  h.react(r.pos, r.emoji);
  return true;
}

export function handleNativeReply(d: unknown, h: NativeSocialHandlers): Promise<void> | null {
  const r = replyOf(d);
  if (!r) return null;
  const m = h.messageOf(r.messageId);
  if (!m) return null;
  return h.send(m.from, r.emoji).then(() => undefined, (x: unknown) => {
    h.error((x as { status?: number } | null)?.status === 429 ? SEND_LIMIT : SEND_FAILED);
  });
}

export function replyTextOf(d: unknown): { messageId: string; text: string } | null {
  const r = (d ?? {}) as { messageId?: unknown; text?: unknown };
  if (typeof r.text !== 'string') return null;
  const text = r.text.trim().slice(0, CHAT_MAX_CHARS);
  if (text === '') return null;
  return { messageId: typeof r.messageId === 'string' ? r.messageId : '', text };
}

export interface NativeReplyTextHandlers extends NativeSocialHandlers {
  chat: ((text: string) => boolean) | null;
}

export function handleNativeReplyText(d: unknown, h: NativeReplyTextHandlers): Promise<void> | null {
  const r = replyTextOf(d);
  if (!r) return null;
  if (h.chat) {
    if (!h.chat(r.text)) h.error(SEND_FAILED);
    return Promise.resolve();
  }
  const m = r.messageId ? h.messageOf(r.messageId) : undefined;
  if (!m) return null;
  return h.send(m.from, r.text).then(() => undefined, (x: unknown) => {
    h.error((x as { status?: number } | null)?.status === 429 ? SEND_LIMIT : SEND_FAILED);
  });
}
