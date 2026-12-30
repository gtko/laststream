import { allowedOrigins } from '../config/runtime-env.js';
import { type SharedLimits, sharedLimiterFor } from '../rate-limit-shared.js';
import { IDENTITY_HEADER, type PartyBackend } from './backend.js';
import { cleanGuestName, guestIdentity, verifyGuestToken } from './guest.js';
import { CLOSE, type Identity } from './protocol.js';
import { refusedSocket } from './refuse.js';
import { verifyTicket } from './ticket.js';

export const ROOM_ID = /^[A-Za-z0-9_-]{16,32}$/;
export const PARTY_WS_PATH = /^\/party\/([A-Za-z0-9_-]{16,32})\/ws$/;

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const rateLimited = (retryAfterSec: number): Response =>
  new Response(JSON.stringify({ error: 'rate_limited' }), {
    status: 429,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'retry-after': String(retryAfterSec) },
  });

const ipUpgrades = sharedLimiterFor('partyUpgrade', 60, 60_000);
const accountUpgrades = sharedLimiterFor('partyAccountUpgrade', 30, 60_000);

export async function handlePartyWs(
  request: Request,
  options: { party: PartyBackend | undefined; secret: string; ip: string | undefined; now?: number; shared?: SharedLimits },
): Promise<Response> {
  const url = new URL(request.url);
  const match = PARTY_WS_PATH.exec(url.pathname);
  if (match === null) return json(404, { error: 'not_found' });
  const roomId = match[1] ?? '';
  if (options.party === undefined) return json(501, { error: 'party_unavailable' });
  if (request.method !== 'GET' || request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return json(426, { error: 'upgrade_required' });
  const origin = request.headers.get('origin');
  if (origin !== null && !allowedOrigins().includes(origin) && origin !== url.origin) return json(403, { error: 'origin_forbidden' });
  const verdict = await ipUpgrades(options.shared, `ip:${options.ip ?? 'inconnu'}`);
  if (!verdict.allowed) return rateLimited(verdict.retryAfterSec);
  const now = options.now ?? Date.now();
  let identity: Identity | undefined;
  const guestToken = url.searchParams.get('t');
  if (guestToken === null) {
    identity = verifyTicket(url.searchParams.get('ticket') ?? '', roomId, now, options.secret);
  } else {
    const verified = await verifyGuestToken(guestToken, roomId, now, options.secret);
    if (verified === undefined) return refusedSocket(CLOSE.expired, 'expired');
    const name = cleanGuestName(url.searchParams.get('name'));
    if (name === undefined) return json(400, { error: 'invalid_name' });
    identity = guestIdentity(verified.guestId, name, verified.avatar);
  }
  if (identity === undefined) return json(401, { error: 'invalid_ticket' });
  const perAccount = await accountUpgrades(options.shared, `account:${identity.accountId}`);
  if (!perAccount.allowed) return rateLimited(perAccount.retryAfterSec);
  const headers = new Headers(request.headers);
  headers.set(IDENTITY_HEADER, Buffer.from(JSON.stringify(identity), 'utf8').toString('base64url'));
  const forwarded = new URL(url);
  forwarded.searchParams.delete('ticket');
  forwarded.searchParams.delete('t');
  forwarded.searchParams.delete('name');
  return options.party.room(roomId).fetch(new Request(forwarded.toString(), { method: 'GET', headers }));
}
