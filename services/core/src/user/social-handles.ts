import { purgeEveningRows } from './social-evenings-store.js';
import type { SqlDb } from './sql.js';

export const HANDLE_TAG_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const HANDLE_TAG_LENGTH = 4;
export const PID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const PID_LENGTH = 16;
export const FALLBACK_HANDLE_NAME = 'Profil';
const MAX_ALLOCATION_ATTEMPTS = 64;
const HANDLE_NAME_MIN_LENGTH = 2;
const HANDLE_NAME_MAX_LENGTH = 20;
const HANDLE_NAME_PATTERN = /^[\p{L}\p{N} _-]{2,20}$/u;
const HANDLE_TAG_INPUT_PATTERN = /^[0-9A-Za-z]{4}$/;

export type RandomBytes = (bytes: Uint8Array) => void;

const cryptoRandomBytes: RandomBytes = (bytes) => {
  globalThis.crypto.getRandomValues(bytes);
};

interface Handle {
  name: string;
  tag: string;
  full: string;
}

export interface ParsedHandle extends Handle {
  key: string;
}

export function normalizeHandleName(name: string): string {
  return name.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function isValidHandleName(name: string): boolean {
  return HANDLE_NAME_PATTERN.test(name);
}

export function handleNameFromProfileName(profileName: string): string {
  const cleaned = profileName.normalize('NFC').replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const name = [...cleaned].slice(0, HANDLE_NAME_MAX_LENGTH).join('').trim();
  return [...name].length >= HANDLE_NAME_MIN_LENGTH ? name : FALLBACK_HANDLE_NAME;
}

function randomSymbols(alphabet: string, length: number, random: RandomBytes): string {
  const limit = 256 - (256 % alphabet.length);
  const byte = new Uint8Array(1);
  let out = '';
  while (out.length < length) {
    random(byte);
    const value = byte[0] ?? 0;
    if (value < limit) out += alphabet[value % alphabet.length];
  }
  return out;
}

export function generateHandleTag(random: RandomBytes = cryptoRandomBytes): string {
  return randomSymbols(HANDLE_TAG_ALPHABET, HANDLE_TAG_LENGTH, random);
}

export function generatePid(random: RandomBytes = cryptoRandomBytes): string {
  return randomSymbols(PID_ALPHABET, PID_LENGTH, random);
}

export function parseHandle(input: string): ParsedHandle | null {
  const parts = input.trim().split('#');
  if (parts.length !== 2) return null;
  const name = (parts[0] ?? '').trim();
  const rawTag = parts[1] ?? '';
  if (!isValidHandleName(name) || !HANDLE_TAG_INPUT_PATTERN.test(rawTag)) return null;
  const tag = rawTag.toUpperCase();
  for (const symbol of tag) {
    if (!HANDLE_TAG_ALPHABET.includes(symbol)) return null;
  }
  return { name, key: normalizeHandleName(name), tag, full: `${name}#${tag}` };
}

function isPidTaken(db: SqlDb, pid: string): boolean {
  return db.prepare('SELECT 1 AS taken FROM profiles WHERE pid = ? LIMIT 1').get(pid) !== undefined;
}

function isTagTaken(db: SqlDb, key: string, tag: string, profileId: string): boolean {
  return db.prepare('SELECT 1 AS taken FROM profiles WHERE handle_key = ? AND handle_tag = ? AND id <> ? LIMIT 1').get(key, tag, profileId) !== undefined;
}

function allocatePid(db: SqlDb, random: RandomBytes): string {
  for (let attempt = 0; attempt < MAX_ALLOCATION_ATTEMPTS; attempt++) {
    const pid = generatePid(random);
    if (!isPidTaken(db, pid)) return pid;
  }
  throw new Error('attribution du pid impossible (collisions répétées)');
}

function allocateTag(db: SqlDb, key: string, profileId: string, random: RandomBytes): string {
  for (let attempt = 0; attempt < MAX_ALLOCATION_ATTEMPTS; attempt++) {
    const tag = generateHandleTag(random);
    if (!isTagTaken(db, key, tag, profileId)) return tag;
  }
  throw new Error('attribution du tag impossible (collisions répétées)');
}

export function drawNewHandleTag(db: SqlDb, profileId: string, key: string, currentTag: string, random: RandomBytes = cryptoRandomBytes): string {
  for (let attempt = 0; attempt < MAX_ALLOCATION_ATTEMPTS; attempt++) {
    const tag = generateHandleTag(random);
    if (tag !== currentTag && !isTagTaken(db, key, tag, profileId)) return tag;
  }
  throw new Error('attribution du tag impossible (collisions répétées)');
}

export function syncProfileIdentity(
  db: SqlDb,
  accountId: string,
  profileId: string,
  profileName: string,
  isKid: boolean,
  random: RandomBytes = cryptoRandomBytes,
): void {
  const row = db.prepare('SELECT pid, handle_tag FROM profiles WHERE id = ? AND account_id = ?').get(profileId, accountId) as
    | { pid: string | null; handle_tag: string | null }
    | undefined;
  if (row === undefined) return;
  if (isKid) {
    if (row.pid !== null) clearIdentity(db, profileId, row.pid);
    return;
  }
  const name = handleNameFromProfileName(profileName);
  const key = normalizeHandleName(name);
  if (row.pid === null) {
    const pid = allocatePid(db, random);
    const tag = allocateTag(db, key, profileId, random);
    db.prepare('UPDATE profiles SET pid = ?, handle_name = ?, handle_key = ?, handle_tag = ? WHERE id = ?').run(pid, name, key, tag, profileId);
    return;
  }
  const keptTag = row.handle_tag;
  const tag = keptTag !== null && !isTagTaken(db, key, keptTag, profileId) ? keptTag : allocateTag(db, key, profileId, random);
  db.prepare('UPDATE profiles SET handle_name = ?, handle_key = ?, handle_tag = ? WHERE id = ?').run(name, key, tag, profileId);
}

export function backfillProfileIdentities(db: SqlDb, random: RandomBytes = cryptoRandomBytes): void {
  const rows = db.prepare('SELECT id, account_id, name FROM profiles WHERE is_kid = 0 ORDER BY created_at, id').all() as {
    id: string;
    account_id: string;
    name: string;
  }[];
  for (const row of rows) {
    syncProfileIdentity(db, row.account_id, row.id, row.name, false, random);
  }
}

export function revokeLegacyFriendship(db: SqlDb, pidA: string, pidB: string): void {
  const rowA = db.prepare('SELECT account_id FROM profiles WHERE pid = ?').get(pidA) as { account_id: string } | undefined;
  const rowB = db.prepare('SELECT account_id FROM profiles WHERE pid = ?').get(pidB) as { account_id: string } | undefined;
  if (rowA === undefined || rowB === undefined || rowA.account_id === rowB.account_id) return;
  if (principalPidOf(db, rowA.account_id) !== pidA || principalPidOf(db, rowB.account_id) !== pidB) return;
  const low = rowA.account_id < rowB.account_id ? rowA.account_id : rowB.account_id;
  const high = rowA.account_id < rowB.account_id ? rowB.account_id : rowA.account_id;
  db.prepare('DELETE FROM friendships WHERE low_id = ? AND high_id = ?').run(low, high);
}

function revokeLegacyFriendshipsOf(db: SqlDb, pid: string): void {
  const rows = db
    .prepare('SELECT CASE WHEN low_pid = ? THEN high_pid ELSE low_pid END AS other FROM profile_friendships WHERE low_pid = ? OR high_pid = ?')
    .all(pid, pid, pid) as { other: string }[];
  for (const row of rows) revokeLegacyFriendship(db, pid, row.other);
}

function principalPidOf(db: SqlDb, accountId: string): string | undefined {
  const row = db
    .prepare('SELECT pid FROM profiles WHERE account_id = ? AND is_kid = 0 AND pid IS NOT NULL ORDER BY created_at, id LIMIT 1')
    .get(accountId) as { pid: string } | undefined;
  return row?.pid;
}

export function linkInvitedPrincipals(db: SqlDb, accountId: string, now: number): void {
  const pairs: { inviter: string; invitee: string }[] = [];
  const invitedBy = db
    .prepare('SELECT inviter_id FROM invites WHERE used_by = ? AND inviter_id IS NOT NULL AND auto_friend = 1')
    .get(accountId) as { inviter_id: string } | undefined;
  if (invitedBy !== undefined) pairs.push({ inviter: invitedBy.inviter_id, invitee: accountId });
  const invitees = db
    .prepare('SELECT used_by FROM invites WHERE inviter_id = ? AND used_by IS NOT NULL AND auto_friend = 1')
    .all(accountId) as { used_by: string }[];
  for (const row of invitees) pairs.push({ inviter: accountId, invitee: row.used_by });
  for (const { inviter, invitee } of pairs) {
    const a = principalPidOf(db, inviter);
    const b = principalPidOf(db, invitee);
    if (a === undefined || b === undefined) continue;
    const low = a < b ? a : b;
    const high = a < b ? b : a;
    db.prepare(
      `INSERT INTO profile_friendships (low_pid, high_pid, requested_by, status, created_at, accepted_at) VALUES (?, ?, ?, 'accepted', ?, ?)
       ON CONFLICT (low_pid, high_pid) DO NOTHING`,
    ).run(low, high, a, now, now);
  }
}

export function settleGroupAfterLeave(db: SqlDb, groupId: string, leaverPid: string): void {
  const first = db
    .prepare('SELECT pid FROM social_group_members WHERE group_id = ? ORDER BY joined_at, pid LIMIT 1')
    .get(groupId) as { pid: string } | undefined;
  if (first === undefined) {
    db.prepare('DELETE FROM social_groups WHERE id = ?').run(groupId);
    return;
  }
  db.prepare('UPDATE social_groups SET created_by = ? WHERE id = ? AND created_by = ?').run(first.pid, groupId, leaverPid);
}

export function purgeSocialData(db: SqlDb, pid: string): void {
  revokeLegacyFriendshipsOf(db, pid);
  db.prepare('DELETE FROM profile_friendships WHERE low_pid = ? OR high_pid = ?').run(pid, pid);
  db.prepare('DELETE FROM profile_presence WHERE profile_pid = ?').run(pid);
  db.prepare('DELETE FROM profile_relations WHERE owner_pid = ? OR target_pid = ?').run(pid, pid);
  db.prepare('DELETE FROM messages WHERE from_pid = ? OR to_pid = ?').run(pid, pid);
  db.prepare('DELETE FROM message_reactions WHERE pid = ?').run(pid);
  db.prepare('DELETE FROM poll_votes WHERE pid = ?').run(pid);
  db.prepare('DELETE FROM activity WHERE pid = ?').run(pid);
  db.prepare('DELETE FROM recommendations WHERE pid = ?').run(pid);
  db.prepare(
    'UPDATE invites SET sent_at = NULL WHERE used_at IS NULL AND id IN (SELECT invite_id FROM share_links WHERE author_pid = ? AND invite_id IS NOT NULL)',
  ).run(pid);
  db.prepare('DELETE FROM share_links WHERE author_pid = ?').run(pid);
  db.prepare('DELETE FROM shared_list_items WHERE list_id IN (SELECT id FROM shared_lists WHERE owner_pid = ?)').run(pid);
  db.prepare('DELETE FROM shared_list_members WHERE list_id IN (SELECT id FROM shared_lists WHERE owner_pid = ?)').run(pid);
  db.prepare('DELETE FROM shared_lists WHERE owner_pid = ?').run(pid);
  db.prepare('DELETE FROM shared_list_items WHERE added_by = ?').run(pid);
  db.prepare('DELETE FROM shared_list_members WHERE pid = ?').run(pid);
  const groups = db.prepare('SELECT group_id FROM social_group_members WHERE pid = ?').all(pid) as { group_id: string }[];
  db.prepare('DELETE FROM social_group_members WHERE pid = ?').run(pid);
  for (const group of groups) settleGroupAfterLeave(db, group.group_id, pid);
  db.prepare('DELETE FROM notes WHERE author_pid = ?').run(pid);
  db.prepare('DELETE FROM blocks WHERE blocker_pid = ? OR blocked_pid = ?').run(pid, pid);
  db.prepare('DELETE FROM join_requests WHERE requester_pid = ? OR host_pid = ?').run(pid, pid);
  db.prepare('DELETE FROM social_prefs WHERE profile_pid = ?').run(pid);
  purgeEveningRows(db, pid);
}

function clearIdentity(db: SqlDb, profileId: string, pid: string): void {
  purgeSocialData(db, pid);
  db.prepare('UPDATE profiles SET pid = NULL, handle_name = NULL, handle_key = NULL, handle_tag = NULL WHERE id = ?').run(profileId);
}
