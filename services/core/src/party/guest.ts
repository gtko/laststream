import { GUEST_NAME_MAX, GUEST_SESSION_MS, type Identity } from './protocol.js';
import { guestAvatarOf } from '../user/avatar.js';
import { stripInvisible } from './text.js';

const PURPOSE = 'lastaddon-party-guest-v1';
const LINK_PURPOSE = 'lastaddon-party-room-invite-v1';
const GUEST_ID = /^[A-Za-z0-9_-]{16,64}$/;
const MAX_TOKEN_CHARS = 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const GUEST_KEY_PREFIX = 'guest:';
export const GUEST_COLOR = '#64748b';

interface GuestPayload {
  purpose: typeof PURPOSE;
  roomId: string;
  gid: string;
  exp: number;
  av?: string;
}

function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64url(text: string): Uint8Array<ArrayBuffer> | undefined {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return undefined;
  try {
    return Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
  } catch {
    return undefined;
  }
}

async function macKey(secret: string, usage: 'sign' | 'verify', purpose: string = PURPOSE) {
  if (secret.length === 0) throw new RangeError('secret vide');
  const master = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: encoder.encode(purpose) }, master, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, [usage]);
}

export interface GuestToken {
  token: string;
  expiresAt: string;
}

export function newGuestId(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(16)));
}

export async function signGuestToken(roomId: string, now: number, secret: string, options: { gid?: string; exp?: number; avatar?: string } = {}): Promise<GuestToken> {
  const exp = options.exp ?? now + GUEST_SESSION_MS;
  const payload: GuestPayload = { purpose: PURPOSE, roomId, gid: options.gid ?? newGuestId(), exp, ...(options.avatar !== undefined ? { av: options.avatar } : {}) };
  const body = base64url(encoder.encode(JSON.stringify(payload)));
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await macKey(secret, 'sign'), encoder.encode(body)));
  return { token: `${body}.${base64url(signature)}`, expiresAt: new Date(exp).toISOString() };
}

export async function verifyGuestToken(token: string, roomId: string, now: number, secret: string): Promise<{ guestId: string; avatar?: string } | undefined> {
  if (token.length > MAX_TOKEN_CHARS) return undefined;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return undefined;
  const body = token.slice(0, dot);
  const signature = fromBase64url(token.slice(dot + 1));
  if (signature === undefined) return undefined;
  const valid = await crypto.subtle.verify('HMAC', await macKey(secret, 'verify'), signature, encoder.encode(body));
  if (!valid) return undefined;
  const bytes = fromBase64url(body);
  if (bytes === undefined) return undefined;
  let payload: Partial<GuestPayload>;
  try {
    payload = JSON.parse(decoder.decode(bytes)) as Partial<GuestPayload>;
  } catch {
    return undefined;
  }
  if (
    payload.purpose !== PURPOSE ||
    payload.roomId !== roomId ||
    typeof payload.gid !== 'string' ||
    !GUEST_ID.test(payload.gid) ||
    typeof payload.exp !== 'number' ||
    payload.exp <= now
  ) {
    return undefined;
  }
  const avatar = guestAvatarOf(payload.av);
  return { guestId: payload.gid, ...(avatar !== undefined ? { avatar } : {}) };
}

export function cleanGuestName(raw: string | null): string | undefined {
  if (raw === null) return undefined;
  const name = stripInvisible(raw.slice(0, 200)).normalize('NFC').replace(/\s+/g, ' ').trim();
  const clipped = Array.from(name).slice(0, GUEST_NAME_MAX).join('').trim();
  return clipped === '' ? undefined : clipped;
}

export function guestIdentity(guestId: string, username: string, avatar?: string): Identity {
  return { accountId: `${GUEST_KEY_PREFIX}${guestId}`, username, avatarColor: GUEST_COLOR, ...(avatar !== undefined ? { avatar } : {}), guest: true };
}

interface LinkPayload {
  purpose: typeof LINK_PURPOSE;
  roomId: string;
  epoch: number;
  exp: number;
}

export async function signRoomInviteToken(roomId: string, epoch: number, exp: number, secret: string): Promise<string> {
  const payload: LinkPayload = { purpose: LINK_PURPOSE, roomId, epoch, exp };
  const body = base64url(encoder.encode(JSON.stringify(payload)));
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await macKey(secret, 'sign', LINK_PURPOSE), encoder.encode(body)));
  return `${body}.${base64url(signature)}`;
}

export async function verifyRoomInviteToken(token: string, roomId: string, now: number, secret: string): Promise<{ epoch: number; exp: number } | undefined> {
  if (token.length > MAX_TOKEN_CHARS) return undefined;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return undefined;
  const body = token.slice(0, dot);
  const signature = fromBase64url(token.slice(dot + 1));
  if (signature === undefined) return undefined;
  if (!(await crypto.subtle.verify('HMAC', await macKey(secret, 'verify', LINK_PURPOSE), signature, encoder.encode(body)))) return undefined;
  const bytes = fromBase64url(body);
  if (bytes === undefined) return undefined;
  let payload: Partial<LinkPayload>;
  try {
    payload = JSON.parse(decoder.decode(bytes)) as Partial<LinkPayload>;
  } catch {
    return undefined;
  }
  if (
    payload.purpose !== LINK_PURPOSE ||
    payload.roomId !== roomId ||
    typeof payload.epoch !== 'number' ||
    !Number.isInteger(payload.epoch) ||
    payload.epoch < 0 ||
    typeof payload.exp !== 'number' ||
    payload.exp <= now
  ) {
    return undefined;
  }
  return { epoch: payload.epoch, exp: payload.exp };
}
