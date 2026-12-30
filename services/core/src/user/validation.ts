import { canonicalInviteCode } from '../beta/keys.js';
import { z } from 'zod';
import { KID_MAX_AGES } from './store.js';
import { ALL_AVATAR_COLLECTIONS, KID_AVATAR_COLLECTIONS } from './avatar-collections.js';
import { AVATAR_COLLECTION_PATTERN, AVATAR_MAX_LENGTH, AVATAR_PATTERN, collectionOfAvatar } from './avatar.js';

export class UserApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly issues: string[] | undefined;
  readonly retryAfterSec: number | undefined;

  constructor(status: number, code: string, issues?: string[], retryAfterSec?: number) {
    super(code);
    this.name = 'UserApiError';
    this.status = status;
    this.code = code;
    this.issues = issues;
    this.retryAfterSec = retryAfterSec;
  }
}

export function assertAvatarAllowed(avatar: string | null | undefined, isKid: boolean): void {
  if (avatar === null || avatar === undefined) return;
  const colId = collectionOfAvatar(avatar);
  if (colId === undefined) return;
  if (!ALL_AVATAR_COLLECTIONS.has(colId)) throw new UserApiError(400, 'invalid_avatar');
  if (isKid && !KID_AVATAR_COLLECTIONS.has(colId)) throw new UserApiError(400, 'avatar_not_allowed_for_kid');
}

export function parseWith<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => `${issue.path.join('.') || '(racine)'}:${issue.code}`);
    throw new UserApiError(400, 'invalid_body', issues);
  }
  return result.data as z.output<S>;
}

const USERNAME = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9_.-]{2,31}$/, 'nom : 3 à 32 caractères (a-z, 0-9, _ . -)');
const PASSWORD = z.string().min(8).max(256);
const PIN = z.string().regex(/^\d{4}$/);
const AVATAR_COLOR = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const AVATAR = z
  .string()
  .max(AVATAR_MAX_LENGTH)
  .refine((value) => AVATAR_PATTERN.test(value) || AVATAR_COLLECTION_PATTERN.test(value), 'avatar : format inconnu');
const KID_AGE = z.literal([...KID_MAX_AGES]);
const CATALOGS = z.array(z.string().trim().min(1).max(64)).max(50);
const IMDB_ID = z.string().regex(/^tt\d{1,10}$/);
const HTTP_URL = z
  .string()
  .max(2048)
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'url : http ou https attendu');
const MEDIA_TYPE = z.enum(['movie', 'series']);
export const mediaTypeSchema = MEDIA_TYPE;
const SEASON_OR_EPISODE = z.number().int().min(0).max(10_000);
const TMDB_ID = z.number().int().positive().max(1_000_000_000);

export const credentialsSchema = z.object({ username: USERNAME, password: PASSWORD });

export const LOGIN_NAME_PATTERN = /^[a-z0-9][a-z0-9_.@-]{2,31}$/;
export const loginSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(LOGIN_NAME_PATTERN, 'nom : 3 à 32 caractères (a-z, 0-9, _ . - @)'),
  password: z.string().min(1).max(256),
});

export const INVITE_CODE = z.string().trim().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/).transform(canonicalInviteCode);

export const registerSchema = credentialsSchema.extend({ invite: INVITE_CODE.optional(), autoFriend: z.boolean().default(true) });

export const createProfileSchema = z.object({
  name: z.string().trim().min(1).max(40),
  avatarColor: AVATAR_COLOR.default('#3b82f6'),
  avatar: AVATAR.optional(),
  isKid: z.boolean().default(false),
  kidMaxAge: KID_AGE.optional(),
  pin: PIN.optional(),
  allowedCatalogs: CATALOGS.default([]),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  avatarColor: AVATAR_COLOR.optional(),
  avatar: AVATAR.nullable().optional(),
  isKid: z.boolean().optional(),
  kidMaxAge: KID_AGE.optional(),
  pin: PIN.nullable().optional(),
  allowedCatalogs: CATALOGS.optional(),
});

export const pinSchema = z.object({ pin: PIN });

export const passwordChangeSchema = z.object({ current: z.string().min(1).max(256), next: PASSWORD });

export const passwordResetSchema = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), password: PASSWORD });

export const deleteAccountSchema = z.object({ password: z.string().min(1).max(256) });

export const librarySortSchema = z.object({
  type: MEDIA_TYPE.optional(),
  sort: z.enum(['added', 'title']).default('added'),
});

export const libraryWriteSchema = z.object({
  imdbId: IMDB_ID.optional(),
  title: z.string().trim().min(1).max(200),
  poster: HTTP_URL.nullable().optional(),
});

export const progressWriteSchema = z.object({
  type: MEDIA_TYPE,
  tmdbId: TMDB_ID.optional(),
  imdbId: IMDB_ID.optional(),
  season: SEASON_OR_EPISODE.optional(),
  episode: SEASON_OR_EPISODE.optional(),
  positionSec: z.number().finite().min(0).max(1_000_000),
  durationSec: z.number().finite().min(0).max(1_000_000),
  imported: z.boolean().optional(),
});

const MAX_WATCHED_EPISODES = 2000;

const EPISODE_REF = z.object({ season: SEASON_OR_EPISODE, episode: SEASON_OR_EPISODE });

export const watchedWriteSchema = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('movie'), tmdbId: TMDB_ID.optional(), imdbId: IMDB_ID.optional(), watched: z.boolean() }),
    z.object({
      type: z.literal('series'),
      tmdbId: TMDB_ID.optional(),
      imdbId: IMDB_ID.optional(),
      episodes: z.array(EPISODE_REF).min(1).max(MAX_WATCHED_EPISODES),
      watched: z.boolean(),
    }),
  ])
  .refine((body) => body.tmdbId !== undefined || body.imdbId !== undefined, 'tmdbId_ou_imdbId_requis');

export const followWriteSchema = z.object({
  imdbId: IMDB_ID.optional(),
  title: z.string().trim().min(1).max(200),
  poster: HTTP_URL.nullable().optional(),
  notify: z.boolean().default(false),
});

const RATING = z
  .number()
  .min(0)
  .max(5)
  .refine((value) => Number.isInteger(value * 2), 'pas_de_demi_etoile');

export const ratingWriteSchema = z.object({
  rating: RATING,
  imdbId: IMDB_ID.optional(),
  title: z.string().trim().min(1).max(200).optional(),
});

export const followTypeSchema = z.enum(['movie', 'series', 'person']);

export const ratingsQuerySchema = z.object({ type: MEDIA_TYPE.optional() });

export const stremioImportSchema = z.object({
  email: z.string().trim().min(3).max(254),
  password: z.string().min(1).max(512),
  config: z.string().min(1).max(128 * 1024).optional(),
});

export const titleIdParam = z.union([z.string().regex(/^\d{1,10}$/), z.string().regex(/^tt\d{1,10}$/)]);

export const yearParam = z.string().regex(/^\d{4}$/).transform(Number).pipe(z.number().int().min(2000).max(2100));
export const tmdbIdParam = z.string().regex(/^\d{1,10}$/).transform(Number).pipe(TMDB_ID);

export const householdInviteSchema = z.object({ ttlHours: z.literal([24, 72, 168]).optional() });

export const householdCheckQuery = z.object({ token: z.string().min(1).max(64) });

export const householdRedeemSchema = z.object({
  token: z.string().min(1).max(64),
  login: z.string().max(64),
  password: z.string().max(256),
  name: z.string().trim().max(40).optional(),
});
