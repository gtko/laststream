import { ARM_TTL_MS, MAX_REMOTES, PAIR_KEY, REMOTE_IDLE_MS, SCREEN_IDLE_MS, TOKEN } from './protocol.js';

interface RemoteEntry {
  name: string;
  hash: string;
  createdAt: number;
  seen: number;
}

export interface PairData {
  accountId: string;
  createdAt: number;
  screenHash: string;
  screenSeen: number;
  arm: { hash: string; exp: number } | null;
  remotes: Record<string, RemoteEntry>;
}

export type Role = { role: 'screen' } | { role: 'remote'; rid: string; name: string };

export type ClaimResult = { ok: true; rid: string; token: string } | { ok: false; reason: 'expired' | 'invalid' | 'full' };

export interface Secrets {
  hash(secret: string): string;
  pairKey(): string;
  rid(): string;
  token(): string;
}

function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function createPair(accountId: string, screenToken: string, now: number, secrets: Secrets): PairData {
  return { accountId, createdAt: now, screenHash: secrets.hash(screenToken), screenSeen: now, arm: null, remotes: {} };
}

export const pairExpired = (data: PairData, now: number): boolean => now - data.screenSeen > SCREEN_IDLE_MS;

export function pruneRemotes(data: PairData, now: number): boolean {
  let changed = false;
  for (const [rid, entry] of Object.entries(data.remotes)) {
    if (now - entry.seen > REMOTE_IDLE_MS) {
      delete data.remotes[rid];
      changed = true;
    }
  }
  if (data.arm !== null && data.arm.exp <= now) {
    data.arm = null;
    changed = true;
  }
  return changed;
}

export function arm(data: PairData, now: number, secrets: Secrets): { key: string; exp: number } {
  const key = secrets.pairKey();
  const exp = now + ARM_TTL_MS;
  data.arm = { hash: secrets.hash(key), exp };
  return { key, exp };
}

export function claim(data: PairData, key: string, name: string, now: number, secrets: Secrets): ClaimResult {
  pruneRemotes(data, now);
  if (!PAIR_KEY.test(key) || data.arm === null) return { ok: false, reason: data.arm === null ? 'expired' : 'invalid' };
  if (!sameHash(secrets.hash(key), data.arm.hash)) return { ok: false, reason: 'invalid' };
  if (data.arm.exp <= now) {
    data.arm = null;
    return { ok: false, reason: 'expired' };
  }
  if (Object.keys(data.remotes).length >= MAX_REMOTES) return { ok: false, reason: 'full' };
  data.arm = null;
  const rid = secrets.rid();
  const token = secrets.token();
  data.remotes[rid] = { name, hash: secrets.hash(token), createdAt: now, seen: now };
  return { ok: true, rid, token };
}

export function authenticate(data: PairData, token: string, now: number, secrets: Pick<Secrets, 'hash'>): Role | undefined {
  if (!TOKEN.test(token)) return undefined;
  const hash = secrets.hash(token);
  if (sameHash(hash, data.screenHash)) return pairExpired(data, now) ? undefined : { role: 'screen' };
  for (const [rid, entry] of Object.entries(data.remotes)) {
    if (sameHash(hash, entry.hash)) return now - entry.seen > REMOTE_IDLE_MS ? undefined : { role: 'remote', rid, name: entry.name };
  }
  return undefined;
}

export const isRemoteOf = (who: Role | null, rid: string): boolean => who !== null && who.role === 'remote' && who.rid === rid;

export function remoteList(data: PairData, online: ReadonlySet<string>): { rid: string; name: string; online: boolean }[] {
  return Object.entries(data.remotes)
    .sort(([, a], [, b]) => a.createdAt - b.createdAt)
    .map(([rid, entry]) => ({ rid, name: entry.name, online: online.has(rid) }));
}
