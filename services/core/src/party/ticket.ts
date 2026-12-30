import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { type Identity, TICKET_TTL_MS } from './protocol.js';
import { isAvatarValue } from '../user/avatar.js';

const PURPOSE = 'lastaddon-party-ticket-v1';
const LIVE_PURPOSE = 'lastaddon-social-live-ticket-v1';
const MAX_TICKET_CHARS = 2048;

interface TicketPayload extends Identity {
  purpose: typeof PURPOSE;
  roomId: string;
  exp: number;
  nonce: string;
}

const keyFor = (purpose: string, secret: string): Buffer => createHmac('sha256', secret).update(purpose).digest();

function seal(purpose: string, payload: object, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = createHmac('sha256', keyFor(purpose, secret)).update(body).digest('base64url');
  return `${body}.${signature}`;
}

function open(ticket: string, purpose: string, now: number, secret: string): Record<string, unknown> | undefined {
  const dot = ticket.indexOf('.');
  if (dot <= 0 || dot !== ticket.lastIndexOf('.') || ticket.length > MAX_TICKET_CHARS) return undefined;
  const body = ticket.slice(0, dot);
  const signature = Buffer.from(ticket.slice(dot + 1), 'base64url');
  const expected = createHmac('sha256', keyFor(purpose, secret)).update(body).digest();
  if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) return undefined;
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return undefined;
  }
  if (typeof payload !== 'object' || payload === null) return undefined;
  const record = payload as Record<string, unknown>;
  if (record.purpose !== purpose || typeof record.exp !== 'number' || record.exp <= now) return undefined;
  return record;
}

export function signTicket(roomId: string, identity: Identity, now: number, secret: string): { ticket: string; expiresAt: string } {
  const payload: TicketPayload = { purpose: PURPOSE, roomId, ...identity, exp: now + TICKET_TTL_MS, nonce: randomBytes(8).toString('base64url') };
  return { ticket: seal(PURPOSE, payload, secret), expiresAt: new Date(payload.exp).toISOString() };
}

export function verifyTicket(ticket: string, roomId: string, now: number, secret: string): Identity | undefined {
  const payload = open(ticket, PURPOSE, now, secret);
  if (
    payload === undefined ||
    payload.roomId !== roomId ||
    typeof payload.accountId !== 'string' ||
    typeof payload.username !== 'string' ||
    typeof payload.avatarColor !== 'string'
  ) {
    return undefined;
  }
  const avatar = typeof payload.avatar === 'string' && isAvatarValue(payload.avatar) ? { avatar: payload.avatar } : {};
  return { accountId: payload.accountId, username: payload.username, avatarColor: payload.avatarColor, ...avatar };
}

function liveScope(pid: string): string {
  return `social-live:${pid}`;
}

export interface LiveIdentity {
  pid: string;
  accountId: string;
}

export function signLiveTicket(pid: string, accountId: string, now: number, secret: string): { ticket: string; expiresAt: string } {
  const exp = now + TICKET_TTL_MS;
  const payload = { purpose: LIVE_PURPOSE, scope: liveScope(pid), pid, accountId, exp, nonce: randomBytes(8).toString('base64url') };
  return { ticket: seal(LIVE_PURPOSE, payload, secret), expiresAt: new Date(exp).toISOString() };
}

export interface LiveClaims extends LiveIdentity {
  nonce: string;
  exp: number;
}

export function verifyLiveTicketClaims(ticket: string, now: number, secret: string): LiveClaims | undefined {
  const payload = open(ticket, LIVE_PURPOSE, now, secret);
  if (
    payload === undefined ||
    typeof payload.pid !== 'string' ||
    typeof payload.accountId !== 'string' ||
    typeof payload.nonce !== 'string' ||
    payload.nonce === '' ||
    typeof payload.exp !== 'number' ||
    payload.scope !== liveScope(payload.pid)
  ) {
    return undefined;
  }
  return { pid: payload.pid, accountId: payload.accountId, nonce: payload.nonce, exp: payload.exp };
}

export function verifyLiveTicket(ticket: string, now: number, secret: string): LiveIdentity | undefined {
  const claims = verifyLiveTicketClaims(ticket, now, secret);
  return claims === undefined ? undefined : { pid: claims.pid, accountId: claims.accountId };
}
