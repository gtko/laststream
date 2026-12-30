import { randomUUID } from 'node:crypto';
import type { BetaSignal } from '../beta/guard.js';
import * as betaSql from '../beta/keys.js';
import type { BillingState } from '../billing/access.js';
import * as billingSql from '../billing/store.js';
import * as syncSql from '../sync/store.js';
import * as pickSql from '../pick/store.js';
import type { SyncLinkRecord, SyncService } from '../sync/types.js';
import { readAppSettings } from './app-settings.js';
import {
  type HouseholdCreateResult,
  type HouseholdInviteRow,
  type HouseholdInviteView,
  type HouseholdInviteWrite,
  type HouseholdRedeemInput,
  type HouseholdRedeemResult,
  type ProfileLoginRecord,
} from './household.js';
import { storedUserAgent } from './session-device.js';
import { linkInvitedPrincipals, purgeSocialData, syncProfileIdentity } from './social-handles.js';
import { redeemInvite } from './social-store.js';
import type { SqlDb } from './sql.js';
import {
  accountHasProgress,
  countryCode,
  purgeTitleStarts,
  RETENTION_DAYS,
  recordTitleStart,
  shiftDay,
  type TitleStart,
  titleStartKey,
  topTitleStarts,
  utcDay,
} from './title-starts.js';

export type MediaType = 'movie' | 'series';
export const KID_MAX_AGES = [10, 12, 16, 18] as const;
export type KidMaxAge = (typeof KID_MAX_AGES)[number];
export type LibrarySort = 'added' | 'title';

const MAX_SESSIONS_PER_ACCOUNT = 20;

export const SESSION_TOUCH_INTERVAL_MS = 5 * 60_000;

export function titleRef(tmdbId: number | null, imdbId: string | null): string {
  if (tmdbId !== null) return `tmdb:${tmdbId}`;
  if (imdbId !== null) return `imdb:${imdbId}`;
  throw new Error('titleRef : identifiant TMDB ou IMDb requis');
}

export interface Account {
  id: string;
  username: string;
  isOwner: boolean;
  createdAt: string;
}

export interface AccountRecord extends Account {
  passwordHash: string;
  suspended: boolean;
}

export interface SessionAccess {
  status: string | null;
  paidUntil: string | null;
  compUntil: string | null;
}

export type SessionAccount = Account & { lockedProfileId: string | null; access: SessionAccess };

export interface Profile {
  id: string;
  name: string;
  avatarColor: string;
  avatar: string | null;
  isKid: boolean;
  kidMaxAge: KidMaxAge | null;
  hasPin: boolean;
  allowedCatalogs: string[];
  createdAt: string;
}

export interface ProfileRecord extends Profile {
  accountId: string;
  pinHash: string | null;
  pinVersion: number;
  pinFailures: number;
  pinLockedUntil: string | null;
}

export interface ProfileFields {
  name: string;
  avatarColor: string;
  avatar: string | null;
  isKid: boolean;
  kidMaxAge: KidMaxAge | null;
  pinHash: string | null;
  allowedCatalogs: string[];
}

export type ProfileEditableFields = Omit<ProfileFields, 'pinHash'>;

export interface LibraryItem {
  type: MediaType;
  tmdbId: number | null;
  imdbId: string | null;
  title: string;
  poster: string | null;
  addedAt: string;
  visibility: 'private' | 'friends';
}

export type WatchLaterItem = Omit<LibraryItem, 'visibility'>;

export interface LibraryWrite {
  profileId: string;
  type: MediaType;
  tmdbId: number | null;
  imdbId: string | null;
  title: string;
  poster: string | null;
  addedAt: string;
}

export interface ProgressItem {
  type: MediaType;
  tmdbId: number | null;
  imdbId: string | null;
  season: number;
  episode: number;
  positionSec: number;
  durationSec: number;
  updatedAt: string;
  finished: boolean;
  titleRef: string;
}

export interface ProgressWrite {
  profileId: string;
  type: MediaType;
  tmdbId: number | null;
  imdbId: string | null;
  season: number;
  episode: number;
  positionSec: number;
  durationSec: number;
  updatedAt: string;
  finished: boolean;
  country?: string;
  imported?: boolean;
}

export type FollowType = MediaType | 'person';

export interface WatchedTitleItem {
  type: MediaType;
  tmdbId: number | null;
  imdbId: string | null;
  watched: number;
  lastWatchedAt: string;
}

export interface YearPlayItem {
  type: MediaType;
  tmdbId: number;
  season: number;
  episode: number;
  watchedSec: number;
  durationSec: number;
  finished: boolean;
  at: string;
}

const YEAR_PLAYS_MAX = 20_000;
const YEAR_PLAY_MIN_SEC = 300;

export interface WatchedWrite {
  profileId: string;
  type: MediaType;
  tmdbId: number | null;
  imdbId: string | null;
  episodes: readonly { season: number; episode: number }[];
  watched: boolean;
  updatedAt: string;
}

export interface FollowItem {
  type: FollowType;
  tmdbId: number | null;
  imdbId: string | null;
  title: string;
  poster: string | null;
  followedAt: string;
  notify: boolean;
}

export interface FollowWrite extends Omit<FollowItem, 'followedAt'> {
  profileId: string;
  followedAt: string;
}

export interface RatingItem {
  type: MediaType;
  tmdbId: number | null;
  imdbId: string | null;
  title: string | null;
  rating: number;
  ratedAt: string;
}

export interface RatingWrite extends Omit<RatingItem, 'ratedAt'> {
  profileId: string;
  ratedAt: string;
}

interface FollowRow {
  type: FollowType;
  tmdb_id: number | null;
  imdb_id: string | null;
  title: string;
  poster: string | null;
  followed_at: string;
  notify: number;
}

interface RatingRow {
  type: MediaType;
  tmdb_id: number | null;
  imdb_id: string | null;
  title: string | null;
  rating: number;
  rated_at: string;
}

function toFollowItem(row: FollowRow): FollowItem {
  return {
    type: row.type,
    tmdbId: row.tmdb_id,
    imdbId: row.imdb_id,
    title: row.title,
    poster: row.poster,
    followedAt: row.followed_at,
    notify: row.notify === 1,
  };
}

function toRatingItem(row: RatingRow): RatingItem {
  return {
    type: row.type,
    tmdbId: row.tmdb_id,
    imdbId: row.imdb_id,
    title: row.title,
    rating: row.rating,
    ratedAt: row.rated_at,
  };
}

export type SettingsMap = Record<string, unknown>;

interface AccountRow {
  id: string;
  username: string;
  password_hash: string;
  is_owner: number;
  created_at: string;
  suspended_at?: string | null;
}

interface ProfileRow {
  id: string;
  account_id: string;
  name: string;
  avatar_color: string;
  avatar?: string | null;
  is_kid: number;
  kid_max_age: number | null;
  pin_hash: string | null;
  pin_version: number;
  pin_failures: number;
  pin_locked_until: string | null;
  allowed_catalogs: string;
  created_at: string;
}

interface LibraryRow {
  type: MediaType;
  title_ref: string;
  tmdb_id: number | null;
  imdb_id: string | null;
  title: string;
  poster: string | null;
  added_at: string;
  visibility: 'private' | 'friends';
}

interface ProgressRow {
  type: MediaType;
  title_ref: string;
  tmdb_id: number | null;
  imdb_id: string | null;
  season: number;
  episode: number;
  position_sec: number;
  duration_sec: number;
  updated_at: string;
  finished: number;
}

interface YearPlayRow {
  type: MediaType;
  tmdb_id: number;
  season: number;
  episode: number;
  position_sec: number;
  duration_sec: number;
  updated_at: string;
  finished: number;
}

interface WatchedTitleRow {
  type: MediaType;
  tmdb_id: number | null;
  imdb_id: string | null;
  watched: number;
  last_watched_at: string;
}

interface SettingRow {
  key: string;
  value: string;
}

export type CreateAccountResult =
  | { ok: true; account: Account }
  | { ok: false; reason: 'signup_disabled' | 'username_taken' | 'invite_invalid' | 'invite_expired' | 'invites_closed' };

function toAccount(row: Omit<AccountRow, 'password_hash'>): Account {
  return { id: row.id, username: row.username, isOwner: row.is_owner === 1, createdAt: row.created_at };
}

function parseCatalogs(raw: string): string[] {
  try {
    const value = JSON.parse(raw) as unknown;
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function toProfileRecord(row: ProfileRow): ProfileRecord {
  return {
    id: row.id,
    accountId: row.account_id,
    name: row.name,
    avatarColor: row.avatar_color,
    avatar: row.avatar ?? null,
    isKid: row.is_kid === 1,
    kidMaxAge: row.kid_max_age === null ? null : (row.kid_max_age as KidMaxAge),
    hasPin: row.pin_hash !== null,
    pinHash: row.pin_hash,
    pinVersion: row.pin_version,
    pinFailures: row.pin_failures,
    pinLockedUntil: row.pin_locked_until,
    allowedCatalogs: parseCatalogs(row.allowed_catalogs),
    createdAt: row.created_at,
  };
}

export function publicProfile(record: ProfileRecord): Profile {
  return {
    id: record.id,
    name: record.name,
    avatarColor: record.avatarColor,
    avatar: record.avatar,
    isKid: record.isKid,
    kidMaxAge: record.kidMaxAge,
    hasPin: record.hasPin,
    allowedCatalogs: record.allowedCatalogs,
    createdAt: record.createdAt,
  };
}

function toLibraryItem(row: LibraryRow): LibraryItem {
  return {
    type: row.type,
    tmdbId: row.tmdb_id,
    imdbId: row.imdb_id,
    title: row.title,
    poster: row.poster,
    addedAt: row.added_at,
    visibility: row.visibility,
  };
}

function toProgressItem(row: ProgressRow): ProgressItem {
  return {
    type: row.type,
    tmdbId: row.tmdb_id,
    imdbId: row.imdb_id,
    season: row.season,
    episode: row.episode,
    positionSec: row.position_sec,
    durationSec: row.duration_sec,
    updatedAt: row.updated_at,
    finished: row.finished === 1,
    titleRef: row.title_ref,
  };
}

export class UserStore {
  private startsPurgedOn: string | undefined;

  constructor(private readonly db: SqlDb) {}

  transaction<T>(work: () => T): T {
    return this.db.transaction(work);
  }

  close(): void {
    this.db.close();
  }

  countAccounts(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM accounts').get();
    return Number(row?.n ?? 0);
  }

  findAccountRecord(username: string): AccountRecord | undefined {
    const row = this.db
      .prepare('SELECT id, username, password_hash, is_owner, created_at, suspended_at FROM accounts WHERE username = ?')
      .get(username) as AccountRow | undefined;
    if (row === undefined) return undefined;
    return { ...toAccount(row), passwordHash: row.password_hash, suspended: row.suspended_at != null };
  }

  accountRecordById(accountId: string): AccountRecord | undefined {
    const row = this.db
      .prepare('SELECT id, username, password_hash, is_owner, created_at, suspended_at FROM accounts WHERE id = ?')
      .get(accountId) as AccountRow | undefined;
    if (row === undefined) return undefined;
    return { ...toAccount(row), passwordHash: row.password_hash, suspended: row.suspended_at != null };
  }

  createAccount(input: {
    username: string;
    passwordHash: string;
    allowSignup: boolean;
    inviteCode?: string;
    autoFriend?: boolean;
    now: string;
  }): CreateAccountResult {
    return this.transaction((): CreateAccountResult => {
      const isFirst = this.countAccounts() === 0;
      const invite = !isFirst && input.inviteCode !== undefined;
      if (!isFirst && !invite && !input.allowSignup) return { ok: false, reason: 'signup_disabled' };
      const settings = readAppSettings(this.db);
      const ownLink = input.inviteCode !== undefined && (billingSql.isPaidInvite(this.db, input.inviteCode) || betaSql.isBetaKey(this.db, input.inviteCode));
      if (invite && !settings.invitesOpen && !ownLink) {
        return { ok: false, reason: 'invites_closed' };
      }
      if (this.findAccountRecord(input.username) !== undefined) return { ok: false, reason: 'username_taken' };
      if (this.db.prepare('SELECT 1 AS n FROM profile_logins WHERE login = ?').get(input.username) !== undefined) {
        return { ok: false, reason: 'username_taken' };
      }
      if (invite && input.inviteCode !== undefined) {
        const row = this.db.prepare('SELECT used_at, revoked_at, expires_at FROM invites WHERE code = ?').get(input.inviteCode) as
          | { used_at: string | null; revoked_at: string | null; expires_at: number | null }
          | undefined;
        if (row === undefined || row.used_at !== null || row.revoked_at !== null) return { ok: false, reason: 'invite_invalid' };
        if (row.expires_at !== null && Number(row.expires_at) <= Date.parse(input.now)) return { ok: false, reason: 'invite_expired' };
      }
      const account: Account = {
        id: randomUUID(),
        username: input.username,
        isOwner: isFirst,
        createdAt: input.now,
      };
      this.db
        .prepare('INSERT INTO accounts (id, username, password_hash, is_owner, created_at, invite_quota) VALUES (?, ?, ?, ?, ?, ?)')
        .run(account.id, account.username, input.passwordHash, isFirst ? 1 : 0, account.createdAt, settings.inviteDefaultQuota);
      if (invite && input.inviteCode !== undefined && !redeemInvite(this.db, input.inviteCode, account.id, input.now, input.autoFriend !== false).ok) {
        throw new Error('lien de parrainage consommé en cours d\'inscription');
      }
      if (invite && input.inviteCode !== undefined) billingSql.claimPaidSignup(this.db, input.inviteCode, account.id, input.now);
      if (invite && input.inviteCode !== undefined && betaSql.isBetaKey(this.db, input.inviteCode)) {
        billingSql.extendComp(this.db, account.id, betaSql.BETA_ACCESS_MONTHS, input.now, input.now);
      }
      return { ok: true, account };
    });
  }

  changePassword(accountId: string, passwordHash: string, keepHash: string): void {
    this.transaction(() => {
      this.db.prepare('UPDATE accounts SET password_hash = ? WHERE id = ?').run(passwordHash, accountId);
      this.db.prepare('DELETE FROM sessions WHERE account_id = ? AND token_hash <> ?').run(accountId, keepHash);
    });
  }

  deleteAccount(accountId: string): void {
    this.db.prepare('DELETE FROM accounts WHERE id = ?').run(accountId);
  }

  startSession(accountId: string, tokenHash: string, now: string, expiresAt: string, userAgent?: string | null, profileId?: string | null): void {
    this.transaction(() => this.openSession(accountId, tokenHash, now, expiresAt, userAgent, profileId ?? null));
  }

  private openSession(accountId: string, tokenHash: string, now: string, expiresAt: string, userAgent: string | null | undefined, profileId: string | null): void {
    this.db.prepare('DELETE FROM sessions WHERE account_id = ? AND expires_at <= ?').run(accountId, now);
    this.createSession(accountId, tokenHash, now, expiresAt, userAgent, profileId);
    this.db
      .prepare(
        `DELETE FROM sessions WHERE account_id = ? AND profile_id IS ? AND rowid NOT IN (
           SELECT rowid FROM sessions WHERE account_id = ? AND profile_id IS ? ORDER BY rowid DESC LIMIT ?)`,
      )
      .run(accountId, profileId, accountId, profileId, MAX_SESSIONS_PER_ACCOUNT);
  }

  private createSession(
    accountId: string,
    tokenHash: string,
    createdAt: string,
    expiresAt: string,
    userAgent?: string | null,
    profileId: string | null = null,
  ): void {
    this.db
      .prepare('INSERT INTO sessions (token_hash, account_id, created_at, expires_at, user_agent, profile_id) VALUES (?, ?, ?, ?, ?, ?)')
      .run(tokenHash, accountId, createdAt, expiresAt, storedUserAgent(userAgent), profileId);
  }

  accountForSession(tokenHash: string, now: string): SessionAccount | undefined {
    const row = this.db
      .prepare(
        `SELECT a.id, a.username, a.is_owner, a.created_at, s.last_seen_at, s.profile_id,
           b.status AS billing_status, b.paid_until AS billing_paid_until, b.comp_until AS billing_comp_until
         FROM sessions s JOIN accounts a ON a.id = s.account_id LEFT JOIN billing b ON b.account_id = a.id
         WHERE s.token_hash = ? AND s.expires_at > ? AND a.suspended_at IS NULL
           AND (s.profile_id IS NULL OR EXISTS (SELECT 1 FROM profiles p WHERE p.id = s.profile_id))`,
      )
      .get(tokenHash, now) as
      | (Omit<AccountRow, 'password_hash'> & {
          last_seen_at: number | null;
          profile_id: string | null;
          billing_status: string | null;
          billing_paid_until: string | null;
          billing_comp_until: string | null;
        })
      | undefined;
    if (row === undefined) return undefined;
    const nowMs = Date.parse(now);
    if (row.last_seen_at === null || nowMs - Number(row.last_seen_at) >= SESSION_TOUCH_INTERVAL_MS) {
      this.db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(nowMs, tokenHash);
    }
    return {
      ...toAccount(row),
      lockedProfileId: row.profile_id ?? null,
      access: { status: row.billing_status ?? null, paidUntil: row.billing_paid_until ?? null, compUntil: row.billing_comp_until ?? null },
    };
  }

  deleteSession(tokenHash: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }

  deleteOtherSessions(accountId: string, keepHash: string): void {
    this.db.prepare('DELETE FROM sessions WHERE account_id = ? AND token_hash <> ?').run(accountId, keepHash);
  }

  deleteAllSessions(accountId: string): void {
    this.db.prepare('DELETE FROM sessions WHERE account_id = ?').run(accountId);
  }

  deleteProfileSessions(accountId: string, profileId: string): void {
    this.db.prepare('DELETE FROM sessions WHERE account_id = ? AND profile_id = ?').run(accountId, profileId);
  }

  rotateSession(oldHash: string, newHash: string, accountId: string, now: string, expiresAt: string, userAgent?: string | null): boolean {
    return this.transaction(() => {
      const old = this.db
        .prepare('SELECT profile_id FROM sessions WHERE token_hash = ? AND account_id = ? AND expires_at > ?')
        .get(oldHash, accountId, now) as { profile_id: string | null } | undefined;
      if (old === undefined) return false;
      this.db.prepare('DELETE FROM sessions WHERE token_hash = ? AND account_id = ? AND expires_at > ?').run(oldHash, accountId, now);
      this.createSession(accountId, newHash, now, expiresAt, userAgent, old.profile_id ?? null);
      return true;
    });
  }

  listProfiles(accountId: string): ProfileRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM profiles WHERE account_id = ? ORDER BY created_at, id')
      .all(accountId) as unknown as ProfileRow[];
    return rows.map(toProfileRecord);
  }

  findProfile(accountId: string, profileId: string): ProfileRecord | undefined {
    const row = this.db
      .prepare('SELECT * FROM profiles WHERE id = ? AND account_id = ?')
      .get(profileId, accountId) as ProfileRow | undefined;
    return row === undefined ? undefined : toProfileRecord(row);
  }

  insertProfile(accountId: string, profileId: string, fields: ProfileFields, createdAt: string): void {
    this.transaction(() => {
      const adults = Number((this.db.prepare('SELECT COUNT(*) AS n FROM profiles WHERE account_id = ? AND is_kid = 0').get(accountId) as { n: number }).n);
      this.db
        .prepare(
          `INSERT INTO profiles (id, account_id, name, avatar_color, avatar, is_kid, kid_max_age, pin_hash, allowed_catalogs, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          profileId,
          accountId,
          fields.name,
          fields.avatarColor,
          fields.avatar,
          fields.isKid ? 1 : 0,
          fields.kidMaxAge,
          fields.pinHash,
          JSON.stringify(fields.allowedCatalogs),
          createdAt,
        );
      syncProfileIdentity(this.db, accountId, profileId, fields.name, fields.isKid);
      if (!fields.isKid && adults === 0) linkInvitedPrincipals(this.db, accountId, Date.now());
    });
  }

  updateProfile(accountId: string, profileId: string, fields: ProfileEditableFields, pinHash?: string | null): void {
    this.transaction(() => {
      this.updateProfileFields(accountId, profileId, fields);
      if (pinHash !== undefined) this.setPin(accountId, profileId, pinHash);
      syncProfileIdentity(this.db, accountId, profileId, fields.name, fields.isKid);
      if (fields.isKid) this.removeProfileLogin(profileId);
    });
  }

  private removeProfileLogin(profileId: string): boolean {
    this.db.prepare('DELETE FROM sessions WHERE profile_id = ?').run(profileId);
    return Number(this.db.prepare('DELETE FROM profile_logins WHERE profile_id = ?').run(profileId).changes) > 0;
  }

  deleteProfileLogin(accountId: string, profileId: string): boolean {
    return this.transaction((): boolean => {
      const row = this.db.prepare('SELECT 1 AS n FROM profile_logins WHERE profile_id = ? AND account_id = ?').get(profileId, accountId);
      if (row === undefined) return false;
      return this.removeProfileLogin(profileId);
    });
  }

  private updateProfileFields(accountId: string, profileId: string, fields: ProfileEditableFields): void {
    this.db
      .prepare(
        `UPDATE profiles SET name = ?, avatar_color = ?, avatar = ?, is_kid = ?, kid_max_age = ?, allowed_catalogs = ?
         WHERE id = ? AND account_id = ?`,
      )
      .run(
        fields.name,
        fields.avatarColor,
        fields.avatar,
        fields.isKid ? 1 : 0,
        fields.kidMaxAge,
        JSON.stringify(fields.allowedCatalogs),
        profileId,
        accountId,
      );
  }

  setPin(accountId: string, profileId: string, pinHash: string | null): void {
    this.db
      .prepare(
        `UPDATE profiles SET pin_hash = ?, pin_version = pin_version + 1, pin_failures = 0, pin_locked_until = NULL
         WHERE id = ? AND account_id = ?`,
      )
      .run(pinHash, profileId, accountId);
  }

  reservePinAttempt(profileId: string, now: string, lockedUntil: string, maxFailures: number): string | null {
    return this.transaction(() => {
      const row = this.db
        .prepare('SELECT pin_failures, pin_locked_until FROM profiles WHERE id = ?')
        .get(profileId) as { pin_failures: number; pin_locked_until: string | null } | undefined;
      if (row === undefined) return null;
      if (row.pin_locked_until !== null && row.pin_locked_until > now) return row.pin_locked_until;
      const failures = row.pin_failures + 1;
      if (failures >= maxFailures) {
        this.db.prepare('UPDATE profiles SET pin_failures = 0, pin_locked_until = ? WHERE id = ?').run(lockedUntil, profileId);
      } else {
        this.db.prepare('UPDATE profiles SET pin_failures = ? WHERE id = ?').run(failures, profileId);
      }
      return null;
    });
  }

  pinLockedUntil(profileId: string, now: string): string | null {
    const row = this.db.prepare('SELECT pin_locked_until FROM profiles WHERE id = ?').get(profileId) as
      | { pin_locked_until: string | null }
      | undefined;
    if (row === undefined || row.pin_locked_until === null || row.pin_locked_until <= now) return null;
    return row.pin_locked_until;
  }

  resetPinAttempts(profileId: string): void {
    this.db.prepare('UPDATE profiles SET pin_failures = 0, pin_locked_until = NULL WHERE id = ?').run(profileId);
  }

  deleteProfile(accountId: string, profileId: string): boolean {
    return this.transaction(() => {
      const row = this.db.prepare('SELECT pid FROM profiles WHERE id = ? AND account_id = ?').get(profileId, accountId) as
        | { pid: string | null }
        | undefined;
      if (row === undefined) return false;
      if (row.pid) purgeSocialData(this.db, row.pid);
      this.db.prepare('DELETE FROM sessions WHERE profile_id = ?').run(profileId);
      this.db.prepare('DELETE FROM profile_logins WHERE profile_id = ?').run(profileId);
      return this.db.prepare('DELETE FROM profiles WHERE id = ? AND account_id = ?').run(profileId, accountId).changes > 0;
    });
  }

  createHouseholdInvite(write: HouseholdInviteWrite): HouseholdCreateResult {
    return this.transaction((): HouseholdCreateResult => {
      if (this.db.prepare('SELECT 1 AS n FROM profile_logins WHERE profile_id = ?').get(write.profileId) !== undefined) {
        return { ok: false, reason: 'profile_has_login' };
      }
      this.db
        .prepare('UPDATE household_invites SET revoked_at = ? WHERE profile_id = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?')
        .run(write.createdAt, write.profileId, write.createdAt);
      this.db
        .prepare(
          `INSERT INTO household_invites (id, token_hash, account_id, profile_id, created_by_profile, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(write.id, write.tokenHash, write.accountId, write.profileId, write.createdByProfile, write.createdAt, write.expiresAt);
      return { ok: true };
    });
  }

  listHouseholdInvites(accountId: string, since: number): HouseholdInviteRow[] {
    const rows = this.db
      .prepare(
        `SELECT h.id, h.profile_id, p.name AS profile_name, h.created_at, h.expires_at, h.used_at, h.revoked_at
         FROM household_invites h JOIN profiles p ON p.id = h.profile_id
         WHERE h.account_id = ? AND h.created_at >= ?
         ORDER BY h.created_at DESC, h.id`,
      )
      .all(accountId, since) as unknown as {
      id: string;
      profile_id: string;
      profile_name: string;
      created_at: number;
      expires_at: number;
      used_at: number | null;
      revoked_at: number | null;
    }[];
    return rows.map((row) => ({
      id: row.id,
      profileId: row.profile_id,
      profileName: row.profile_name,
      createdAt: Number(row.created_at),
      expiresAt: Number(row.expires_at),
      usedAt: row.used_at === null ? null : Number(row.used_at),
      revokedAt: row.revoked_at === null ? null : Number(row.revoked_at),
    }));
  }

  revokeHouseholdInvite(accountId: string, inviteId: string, now: number): 'ok' | 'not_found' | 'used' {
    return this.transaction((): 'ok' | 'not_found' | 'used' => {
      const row = this.db.prepare('SELECT used_at, revoked_at FROM household_invites WHERE id = ? AND account_id = ?').get(inviteId, accountId) as
        | { used_at: number | null; revoked_at: number | null }
        | undefined;
      if (row === undefined) return 'not_found';
      if (row.used_at !== null) return 'used';
      if (row.revoked_at === null) {
        this.db.prepare('UPDATE household_invites SET revoked_at = ? WHERE id = ?').run(now, inviteId);
      }
      return 'ok';
    });
  }

  householdInviteByTokenHash(tokenHash: string): HouseholdInviteView | undefined {
    const row = this.db
      .prepare(
        `SELECT h.id, h.account_id, h.profile_id, h.created_by_profile, h.expires_at, h.used_at, h.revoked_at,
                p.name AS profile_name, p.avatar AS profile_avatar, p.avatar_color AS profile_color,
                c.name AS inviter_name, c.avatar AS inviter_avatar, c.avatar_color AS inviter_color
         FROM household_invites h
         JOIN profiles p ON p.id = h.profile_id
         LEFT JOIN profiles c ON c.id = h.created_by_profile AND c.account_id = h.account_id
         WHERE h.token_hash = ?`,
      )
      .get(tokenHash) as
      | {
          id: string;
          account_id: string;
          profile_id: string;
          created_by_profile: string | null;
          expires_at: number;
          used_at: number | null;
          revoked_at: number | null;
          profile_name: string;
          profile_avatar: string | null;
          profile_color: string;
          inviter_name: string | null;
          inviter_avatar: string | null;
          inviter_color: string | null;
        }
      | undefined;
    if (row === undefined) return undefined;
    return {
      id: row.id,
      accountId: row.account_id,
      profileId: row.profile_id,
      profileName: row.profile_name,
      profileAvatar: row.profile_avatar ?? null,
      profileAvatarColor: row.profile_color,
      createdByProfile: row.created_by_profile,
      inviterName: row.inviter_name,
      inviterAvatar: row.inviter_avatar ?? null,
      inviterAvatarColor: row.inviter_color,
      expiresAt: Number(row.expires_at),
      usedAt: row.used_at === null ? null : Number(row.used_at),
      revokedAt: row.revoked_at === null ? null : Number(row.revoked_at),
    };
  }

  householdBackdrops(profileId: string, limit: number): string[] {
    const rows = this.db
      .prepare(
        `SELECT poster FROM library_items
         WHERE profile_id = ? AND removed = 0 AND poster IS NOT NULL AND poster <> ''
         ORDER BY added_at DESC, title_ref LIMIT ?`,
      )
      .all(profileId, limit) as { poster: string }[];
    return rows.map((row) => row.poster);
  }

  linkedProfileIdsOf(accountId: string): string[] {
    const rows = this.db.prepare('SELECT profile_id FROM profile_logins WHERE account_id = ? ORDER BY created_at, profile_id').all(accountId) as {
      profile_id: string;
    }[];
    return rows.map((row) => row.profile_id);
  }

  loginOfProfile(profileId: string): string | undefined {
    const row = this.db.prepare('SELECT login FROM profile_logins WHERE profile_id = ?').get(profileId) as { login: string } | undefined;
    return row?.login;
  }

  profileLoginRecord(login: string): ProfileLoginRecord | undefined {
    const row = this.db
      .prepare(
        `SELECT pl.login, pl.password_hash, pl.account_id, pl.profile_id, a.is_owner, a.suspended_at
         FROM profile_logins pl JOIN accounts a ON a.id = pl.account_id
         WHERE pl.login = ?`,
      )
      .get(login) as
      | { login: string; password_hash: string; account_id: string; profile_id: string; is_owner: number; suspended_at: string | null }
      | undefined;
    if (row === undefined) return undefined;
    return {
      login: row.login,
      passwordHash: row.password_hash,
      accountId: row.account_id,
      profileId: row.profile_id,
      isOwner: Number(row.is_owner) === 1,
      suspended: row.suspended_at != null,
    };
  }

  redeemHouseholdInvite(input: HouseholdRedeemInput): HouseholdRedeemResult {
    return this.transaction((): HouseholdRedeemResult => {
      const row = this.db
        .prepare(
          `SELECT h.id, h.account_id, h.profile_id, h.expires_at, h.used_at, h.revoked_at, a.suspended_at
           FROM household_invites h JOIN accounts a ON a.id = h.account_id
           WHERE h.token_hash = ?`,
        )
        .get(input.tokenHash) as
        | {
            id: string;
            account_id: string;
            profile_id: string;
            expires_at: number;
            used_at: number | null;
            revoked_at: number | null;
            suspended_at: string | null;
          }
        | undefined;
      if (row === undefined) return { ok: false, reason: 'unknown' };
      if (row.used_at !== null) return { ok: false, reason: 'used' };
      if (row.revoked_at !== null) return { ok: false, reason: 'revoked' };
      if (Number(row.expires_at) <= input.now) return { ok: false, reason: 'expired' };
      if (row.suspended_at != null) return { ok: false, reason: 'account_suspended' };
      const taken = this.db
        .prepare('SELECT 1 AS n FROM accounts WHERE username = ? UNION ALL SELECT 1 AS n FROM profile_logins WHERE login = ?')
        .get(input.login, input.login);
      if (taken !== undefined) return { ok: false, reason: 'login_taken' };
      if (this.db.prepare('SELECT 1 AS n FROM profile_logins WHERE profile_id = ?').get(row.profile_id) !== undefined) {
        return { ok: false, reason: 'used' };
      }
      const consumed = this.db
        .prepare('UPDATE household_invites SET used_at = ?, used_login = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL')
        .run(input.now, input.login, row.id);
      if (consumed.changes === 0) return { ok: false, reason: 'used' };
      this.db
        .prepare('INSERT INTO profile_logins (login, password_hash, account_id, profile_id, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(input.login, input.passwordHash, row.account_id, row.profile_id, input.now);
      if (input.name !== null) {
        this.db.prepare('UPDATE profiles SET name = ? WHERE id = ? AND account_id = ?').run(input.name, row.profile_id, row.account_id);
        syncProfileIdentity(this.db, row.account_id, row.profile_id, input.name, false);
      }
      this.openSession(
        row.account_id,
        input.sessionHash,
        new Date(input.now).toISOString(),
        input.sessionExpiresAt,
        input.userAgent,
        row.profile_id,
      );
      return { ok: true, accountId: row.account_id, profileId: row.profile_id };
    });
  }

  importMany(library: readonly LibraryWrite[], progress: readonly ProgressWrite[]): void {
    this.transaction(() => {
      for (const write of library) this.upsertLibraryItem(write);
      for (const write of progress) this.upsertProgress(write);
    });
  }

  listLibrary(profileId: string, type: MediaType | undefined, sort: LibrarySort): LibraryItem[] {
    const order = sort === 'title' ? 'title COLLATE NOCASE, title_ref' : 'added_at DESC, title_ref';
    const typeClause = type === undefined ? '' : 'AND type = ?';
    const params: string[] = type === undefined ? [profileId] : [profileId, type];
    const rows = this.db
      .prepare(
        `SELECT type, title_ref, tmdb_id, imdb_id, title, poster, added_at, visibility FROM library_items
         WHERE profile_id = ? AND removed = 0 ${typeClause} ORDER BY ${order}`,
      )
      .all(...params) as unknown as LibraryRow[];
    return rows.map(toLibraryItem);
  }

  upsertLibraryItem(write: LibraryWrite): void {
    this.db
      .prepare(
        `INSERT INTO library_items (profile_id, type, title_ref, tmdb_id, imdb_id, title, poster, added_at, removed)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
         ON CONFLICT(profile_id, type, title_ref) DO UPDATE SET
           tmdb_id = COALESCE(excluded.tmdb_id, library_items.tmdb_id),
           imdb_id = COALESCE(excluded.imdb_id, library_items.imdb_id),
           title = excluded.title,
           poster = excluded.poster,
           added_at = CASE WHEN library_items.removed = 1 THEN excluded.added_at ELSE library_items.added_at END,
           removed = 0`,
      )
      .run(
        write.profileId,
        write.type,
        titleRef(write.tmdbId, write.imdbId),
        write.tmdbId,
        write.imdbId,
        write.title,
        write.poster,
        write.addedAt,
      );
  }

  removeLibraryItem(profileId: string, type: MediaType, ref: string): void {
    this.db
      .prepare('UPDATE library_items SET removed = 1 WHERE profile_id = ? AND type = ? AND title_ref = ?')
      .run(profileId, type, ref);
  }

  listWatchLater(profileId: string): WatchLaterItem[] {
    const rows = this.db
      .prepare(
        `SELECT type, tmdb_id, imdb_id, title, poster, added_at FROM watch_later_items
         WHERE profile_id = ? AND removed = 0 ORDER BY added_at DESC, title_ref`,
      )
      .all(profileId);
    return rows.map((r) => ({
      type: r.type as MediaType,
      tmdbId: r.tmdb_id === null ? null : Number(r.tmdb_id),
      imdbId: typeof r.imdb_id === 'string' ? r.imdb_id : null,
      title: String(r.title),
      poster: typeof r.poster === 'string' ? r.poster : null,
      addedAt: String(r.added_at),
    }));
  }

  upsertWatchLater(write: LibraryWrite): void {
    this.db
      .prepare(
        `INSERT INTO watch_later_items (profile_id, type, title_ref, tmdb_id, imdb_id, title, poster, added_at, removed)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
         ON CONFLICT(profile_id, type, title_ref) DO UPDATE SET
           tmdb_id = COALESCE(excluded.tmdb_id, watch_later_items.tmdb_id),
           imdb_id = COALESCE(excluded.imdb_id, watch_later_items.imdb_id),
           title = excluded.title,
           poster = excluded.poster,
           added_at = CASE WHEN watch_later_items.removed = 1 THEN excluded.added_at ELSE watch_later_items.added_at END,
           removed = 0`,
      )
      .run(write.profileId, write.type, titleRef(write.tmdbId, write.imdbId), write.tmdbId, write.imdbId, write.title, write.poster, write.addedAt);
  }

  removeWatchLater(profileId: string, type: MediaType, ref: string): void {
    this.db
      .prepare('UPDATE watch_later_items SET removed = 1 WHERE profile_id = ? AND type = ? AND title_ref = ?')
      .run(profileId, type, ref);
  }

  upsertProgress(write: ProgressWrite): void {
    const ref = titleRef(write.tmdbId, write.imdbId);
    const country = write.country === undefined ? undefined : countryCode(write.country);
    const starts = country !== undefined && !accountHasProgress(this.db, write.profileId, write.type, ref);
    this.db
      .prepare(
        `INSERT INTO progress (profile_id, type, title_ref, tmdb_id, imdb_id, season, episode, position_sec, duration_sec, updated_at, finished, manual)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(profile_id, type, title_ref, season, episode) DO UPDATE SET
           tmdb_id = COALESCE(excluded.tmdb_id, progress.tmdb_id),
           imdb_id = COALESCE(excluded.imdb_id, progress.imdb_id),
           position_sec = excluded.position_sec,
           duration_sec = excluded.duration_sec,
           updated_at = excluded.updated_at,
           finished = excluded.finished,
           manual = excluded.manual
         WHERE excluded.updated_at >= progress.updated_at`,
      )
      .run(
        write.profileId,
        write.type,
        ref,
        write.tmdbId,
        write.imdbId,
        write.season,
        write.episode,
        write.positionSec,
        write.durationSec,
        write.updatedAt,
        write.finished ? 1 : 0,
        write.imported === true ? 1 : 0,
      );
    if (country !== undefined && starts) {
      const day = utcDay(write.updatedAt);
      if (day !== this.startsPurgedOn) {
        purgeTitleStarts(this.db, shiftDay(day, -RETENTION_DAYS));
        this.startsPurgedOn = day;
      }
      recordTitleStart(this.db, day, country, titleStartKey(write.type, ref));
    }
  }

  topStarts(country: string, sinceDay: string, limit: number): TitleStart[] {
    return topTitleStarts(this.db, countryCode(country), sinceDay, limit);
  }

  progressForTitle(profileId: string, type: MediaType, ref: string): ProgressItem[] {
    const rows = this.db
      .prepare('SELECT * FROM progress WHERE profile_id = ? AND type = ? AND title_ref = ? ORDER BY season, episode')
      .all(profileId, type, ref) as unknown as ProgressRow[];
    return rows.map(toProgressItem);
  }

  progressEpisode(profileId: string, type: MediaType, ref: string, season: number, episode: number): ProgressItem | undefined {
    const row = this.db
      .prepare('SELECT * FROM progress WHERE profile_id = ? AND type = ? AND title_ref = ? AND season = ? AND episode = ?')
      .get(profileId, type, ref, season, episode) as ProgressRow | undefined;
    return row === undefined ? undefined : toProgressItem(row);
  }

  latestProgressPerTitle(profileId: string): ProgressItem[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM (
           SELECT p.*, ROW_NUMBER() OVER (
             PARTITION BY p.type, p.title_ref
             ORDER BY p.updated_at DESC, p.season DESC, p.episode DESC
           ) AS rn
           FROM progress p WHERE p.profile_id = ?
         ) WHERE rn = 1 ORDER BY updated_at DESC`,
      )
      .all(profileId) as unknown as ProgressRow[];
    return rows.map(toProgressItem);
  }

  watchedTitles(profileId: string): WatchedTitleItem[] {
    const rows = this.db
      .prepare(
        `SELECT type, MAX(tmdb_id) AS tmdb_id, MAX(imdb_id) AS imdb_id,
           SUM(CASE WHEN type = 'movie' OR season > 0 THEN 1 ELSE 0 END) AS watched,
           MAX(updated_at) AS last_watched_at
         FROM progress WHERE profile_id = ? AND finished = 1
         GROUP BY type, title_ref
         HAVING SUM(CASE WHEN type = 'movie' OR season > 0 THEN 1 ELSE 0 END) > 0
         ORDER BY last_watched_at DESC`,
      )
      .all(profileId) as unknown as WatchedTitleRow[];
    return rows.map((row) => ({
      type: row.type,
      tmdbId: row.tmdb_id,
      imdbId: row.imdb_id,
      watched: Number(row.watched),
      lastWatchedAt: row.last_watched_at,
    }));
  }

  yearPlays(profileId: string, from: string, to: string): YearPlayItem[] {
    const rows = this.db
      .prepare(
        `SELECT type, tmdb_id, season, episode, position_sec, duration_sec, updated_at, finished
         FROM progress
         WHERE profile_id = ? AND manual = 0 AND tmdb_id IS NOT NULL AND updated_at >= ? AND updated_at < ?
           AND (finished = 1 OR position_sec >= ?)
         ORDER BY updated_at, type, tmdb_id, season, episode
         LIMIT ?`,
      )
      .all(profileId, from, to, YEAR_PLAY_MIN_SEC, YEAR_PLAYS_MAX) as unknown as YearPlayRow[];
    return rows.map((row) => {
      const duration = Math.max(0, Number(row.duration_sec) || 0);
      const position = Math.max(0, Number(row.position_sec) || 0);
      const finished = row.finished === 1;
      const watched = finished ? Math.max(duration, position) : duration > 0 ? Math.min(position, duration) : position;
      return {
        type: row.type,
        tmdbId: Number(row.tmdb_id),
        season: Number(row.season),
        episode: Number(row.episode),
        watchedSec: Math.round(watched),
        durationSec: Math.round(duration),
        finished,
        at: row.updated_at,
      };
    });
  }

  setWatched(write: WatchedWrite): void {
    this.transaction(() => markWatchedRows(this.db, write));
  }

  listFollows(profileId: string): FollowItem[] {
    const rows = this.db
      .prepare('SELECT type, tmdb_id, imdb_id, title, poster, followed_at, notify FROM follows WHERE profile_id = ? ORDER BY followed_at DESC, title_ref')
      .all(profileId) as unknown as FollowRow[];
    return rows.map(toFollowItem);
  }

  upsertFollow(write: FollowWrite): void {
    this.db
      .prepare(
        `INSERT INTO follows (profile_id, type, title_ref, tmdb_id, imdb_id, title, poster, followed_at, notify)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(profile_id, type, title_ref) DO UPDATE SET
           tmdb_id = COALESCE(excluded.tmdb_id, follows.tmdb_id),
           imdb_id = COALESCE(excluded.imdb_id, follows.imdb_id),
           title = excluded.title,
           poster = excluded.poster,
           notify = excluded.notify`,
      )
      .run(
        write.profileId,
        write.type,
        titleRef(write.tmdbId, write.imdbId),
        write.tmdbId,
        write.imdbId,
        write.title,
        write.poster,
        write.followedAt,
        write.notify ? 1 : 0,
      );
  }

  removeFollow(profileId: string, type: FollowType, ref: string): void {
    this.db.prepare('DELETE FROM follows WHERE profile_id = ? AND type = ? AND title_ref = ?').run(profileId, type, ref);
  }

  listRatings(profileId: string, type: MediaType | undefined): RatingItem[] {
    const typeClause = type === undefined ? '' : 'AND type = ?';
    const params: string[] = type === undefined ? [profileId] : [profileId, type];
    const rows = this.db
      .prepare(`SELECT type, tmdb_id, imdb_id, title, rating, rated_at FROM ratings WHERE profile_id = ? ${typeClause} ORDER BY rated_at DESC, title_ref`)
      .all(...params) as unknown as RatingRow[];
    return rows.map(toRatingItem);
  }

  upsertRating(write: RatingWrite): void {
    this.db
      .prepare(
        `INSERT INTO ratings (profile_id, type, title_ref, tmdb_id, imdb_id, title, rating, rated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(profile_id, type, title_ref) DO UPDATE SET
           tmdb_id = COALESCE(excluded.tmdb_id, ratings.tmdb_id),
           imdb_id = COALESCE(excluded.imdb_id, ratings.imdb_id),
           title = COALESCE(excluded.title, ratings.title),
           rating = excluded.rating,
           rated_at = excluded.rated_at`,
      )
      .run(
        write.profileId,
        write.type,
        titleRef(write.tmdbId, write.imdbId),
        write.tmdbId,
        write.imdbId,
        write.title,
        write.rating,
        write.ratedAt,
      );
  }

  removeRating(profileId: string, type: MediaType, ref: string): void {
    this.db.prepare('DELETE FROM ratings WHERE profile_id = ? AND type = ? AND title_ref = ?').run(profileId, type, ref);
  }

  hiddenContinue(profileId: string): Map<string, string> {
    const rows = this.db
      .prepare('SELECT type, title_ref, hidden_at FROM continue_hidden WHERE profile_id = ?')
      .all(profileId) as { type: string; title_ref: string; hidden_at: string }[];
    return new Map(rows.map((row) => [`${row.type}|${row.title_ref}`, row.hidden_at]));
  }

  hideContinue(profileId: string, type: MediaType, ref: string, hiddenAt: string): void {
    this.db
      .prepare(
        `INSERT INTO continue_hidden (profile_id, type, title_ref, hidden_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(profile_id, type, title_ref) DO UPDATE SET hidden_at = excluded.hidden_at`,
      )
      .run(profileId, type, ref, hiddenAt);
  }

  listSettings(profileId: string): SettingsMap {
    const rows = this.db.prepare('SELECT key, value FROM settings WHERE profile_id = ? ORDER BY key').all(profileId) as unknown as SettingRow[];
    const settings: SettingsMap = {};
    for (const row of rows) settings[row.key] = JSON.parse(row.value) as unknown;
    return settings;
  }

  writeSettings(profileId: string, entries: readonly [string, unknown][]): void {
    this.transaction(() => {
      for (const [key, value] of entries) {
        if (value === null) {
          this.db.prepare('DELETE FROM settings WHERE profile_id = ? AND key = ?').run(profileId, key);
        } else {
          this.db
            .prepare(
              `INSERT INTO settings (profile_id, key, value) VALUES (?, ?, ?)
               ON CONFLICT(profile_id, key) DO UPDATE SET value = excluded.value`,
            )
            .run(profileId, key, JSON.stringify(value));
        }
      }
    });
  }

  getAccountConfig(accountId: string): string | null {
    const row = this.db.prepare('SELECT lastaddon_config AS v FROM accounts WHERE id = ?').get(accountId) as { v: string | null } | undefined;
    if (row === undefined || row.v === null) return null;
    const value = JSON.parse(row.v) as unknown;
    return typeof value === 'string' ? value : null;
  }

  setAccountConfig(accountId: string, value: string | null): void {
    this.db.prepare('UPDATE accounts SET lastaddon_config = ? WHERE id = ?').run(value === null ? null : JSON.stringify(value), accountId);
  }

  getTvSources(accountId: string): string | null {
    const row = this.db.prepare('SELECT tv_sources AS v FROM accounts WHERE id = ?').get(accountId) as { v: string | null } | undefined;
    return row?.v ?? null;
  }

  setTvSources(accountId: string, value: string | null): void {
    this.db.prepare('UPDATE accounts SET tv_sources = ? WHERE id = ?').run(value, accountId);
  }

  listServerServiceRows(): { field: string; sealed: string }[] {
    return this.db
      .prepare('SELECT field, sealed FROM server_services ORDER BY field')
      .all()
      .map((row) => ({ field: String(row.field), sealed: String(row.sealed) }));
  }

  writeServerServices(writes: readonly { field: string; sealed: string | null }[]): void {
    const now = Date.now();
    this.transaction(() => {
      for (const { field, sealed } of writes) {
        if (sealed === null) {
          this.db.prepare('DELETE FROM server_services WHERE field = ?').run(field);
        } else {
          this.db
            .prepare(
              `INSERT INTO server_services (field, sealed, updated_at) VALUES (?, ?, ?)
               ON CONFLICT(field) DO UPDATE SET sealed = excluded.sealed, updated_at = excluded.updated_at`,
            )
            .run(field, sealed, now);
        }
      }
    });
  }

  billingOf(accountId: string): BillingState {
    return billingSql.billingOf(this.db, accountId);
  }

  accountOfBillingCustomer(customerId: string): string | undefined {
    return billingSql.accountOfCustomer(this.db, customerId);
  }

  billingAccountExists(accountId: string): boolean {
    return billingSql.accountExists(this.db, accountId);
  }

  setBillingCustomer(accountId: string, customerId: string, now: string): void {
    billingSql.setCustomer(this.db, accountId, customerId, now);
  }

  applyBillingSubscription(accountId: string, sub: billingSql.SubscriptionWrite, now: string): void {
    billingSql.applySubscription(this.db, accountId, sub, now);
  }

  extendBillingComp(accountId: string, months: number, from: string, now: string): string {
    return billingSql.extendComp(this.db, accountId, months, from, now);
  }

  billingInviterOf(accountId: string): string | null {
    return billingSql.inviterOf(this.db, accountId);
  }

  recordBillingFirstPayment(accountId: string, months: number, now: string): string | null {
    return billingSql.recordFirstPayment(this.db, accountId, months, now);
  }

  billingRewardMonths(accountId: string): number {
    return billingSql.rewardMonthsOf(this.db, accountId);
  }

  markBillingEvent(eventId: string, now: string): boolean {
    return billingSql.markEvent(this.db, eventId, now);
  }

  unmarkBillingEvent(eventId: string): void {
    billingSql.unmarkEvent(this.db, eventId);
  }

  ensurePaidSignup(write: billingSql.PaidSignupWrite, now: string): billingSql.PaidSignup {
    return billingSql.ensurePaidSignup(this.db, write, now);
  }

  paidSignupOf(sessionId: string): billingSql.PaidSignup | undefined {
    return billingSql.paidSignupOf(this.db, sessionId);
  }

  markPaidSignupEmailed(sessionId: string, now: string): boolean {
    return billingSql.markPaidSignupEmailed(this.db, sessionId, now);
  }

  unmarkPaidSignupEmailed(sessionId: string): void {
    billingSql.unmarkPaidSignupEmailed(this.db, sessionId);
  }

  betaStock(total: number, now: string): betaSql.BetaStock {
    return betaSql.betaStock(this.db, total, now);
  }

  requestBetaKey(input: { email: betaSql.NormalizedEmail; lang: string; total: number; now: string; signals?: readonly BetaSignal[] }): betaSql.BetaKeyResult {
    return betaSql.requestBetaKey(this.db, input);
  }

  takeBetaKeysToSend(input: { total: number; now: string; limit: number }): betaSql.BetaKeyToSend[] {
    return betaSql.takeBetaKeysToSend(this.db, input);
  }

  unmarkBetaKeyEmailed(emailKey: string): void {
    betaSql.unmarkBetaKeyEmailed(this.db, emailKey);
  }

  betaKeyStockSetting(): number | null {
    return readAppSettings(this.db).betaKeyStock;
  }

  syncLink(profileId: string, service: SyncService): SyncLinkRecord | undefined {
    return syncSql.syncLink(this.db, profileId, service);
  }

  syncLinks(profileId: string): SyncLinkRecord[] {
    return syncSql.syncLinks(this.db, profileId);
  }

  saveSyncLink(write: syncSql.SyncLinkWrite): void {
    syncSql.saveSyncLink(this.db, write);
  }

  patchSyncLink(profileId: string, service: SyncService, patch: syncSql.SyncLinkPatch, now: string): boolean {
    return syncSql.patchSyncLink(this.db, profileId, service, patch, now);
  }

  claimSyncRun(profileId: string, service: SyncService, now: string, until: string): boolean {
    return syncSql.claimSyncRun(this.db, profileId, service, now, until);
  }

  releaseSyncRun(profileId: string, service: SyncService): void {
    syncSql.releaseSyncRun(this.db, profileId, service);
  }

  scrobbleMark(profileId: string, service: SyncService): syncSql.ScrobbleMark | undefined {
    return syncSql.scrobbleMark(this.db, profileId, service);
  }

  setScrobbleMark(profileId: string, service: SyncService, mark: syncSql.ScrobbleMark | null): void {
    syncSql.setScrobbleMark(this.db, profileId, service, mark);
  }

  deleteSyncLink(profileId: string, service: SyncService): boolean {
    return syncSql.deleteSyncLink(this.db, profileId, service);
  }

  syncLocalData(profileId: string): syncSql.SyncLocalData {
    return syncSql.syncLocalData(this.db, profileId);
  }

  applySyncWrites(profileId: string, writes: syncSql.SyncLocalWrites): void {
    this.transaction(() => syncSql.applySyncWrites(this.db, profileId, writes));
  }

  openPickSession(input: Parameters<typeof pickSql.openPickSession>[1]): void {
    pickSql.openPickSession(this.db, input);
  }

  pickState(accountId: string, now: number, sessionId?: string): pickSql.PickState | undefined {
    return pickSql.pickState(this.db, accountId, now, sessionId);
  }

  joinPickSession(sessionId: string, profileId: string, now: number): boolean {
    return pickSql.joinPickSession(this.db, sessionId, profileId, now);
  }

  recordPickVotes(session: pickSql.PickSessionRow, profileId: string, votes: readonly { k: string; v: 0 | 1 }[], now: number): void {
    pickSql.recordPickVotes(this.db, session, profileId, votes, now);
  }

  endPickSession(accountId: string, sessionId: string, now: number): boolean {
    return pickSql.endPickSession(this.db, accountId, sessionId, now);
  }
}

export function markWatchedRows(db: SqlDb, write: WatchedWrite): void {
  const ref = titleRef(write.tmdbId, write.imdbId);
  const mark = db.prepare(
    `INSERT INTO progress (profile_id, type, title_ref, tmdb_id, imdb_id, season, episode, position_sec, duration_sec, updated_at, finished, manual)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 1, 1)
     ON CONFLICT(profile_id, type, title_ref, season, episode) DO UPDATE SET
       tmdb_id = COALESCE(excluded.tmdb_id, progress.tmdb_id),
       imdb_id = COALESCE(excluded.imdb_id, progress.imdb_id),
       position_sec = CASE WHEN progress.duration_sec > 0 THEN progress.duration_sec ELSE 0 END,
       updated_at = CASE WHEN progress.finished = 1 THEN progress.updated_at ELSE excluded.updated_at END,
       manual = CASE WHEN progress.finished = 1 THEN progress.manual ELSE 1 END,
       finished = 1`,
  );
  const unmark = db.prepare(
    'DELETE FROM progress WHERE profile_id = ? AND type = ? AND title_ref = ? AND season = ? AND episode = ? AND finished = 1',
  );
  for (const { season, episode } of write.episodes) {
    if (write.watched) {
      mark.run(write.profileId, write.type, ref, write.tmdbId, write.imdbId, season, episode, write.updatedAt);
    } else {
      unmark.run(write.profileId, write.type, ref, season, episode);
    }
  }
}
