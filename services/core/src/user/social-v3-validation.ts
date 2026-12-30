import { z } from 'zod';
import type { ConvScope, MessageKind } from './social-v2-store.js';
import { cleanMessageBody, cleanNoteBody, cleanPoster, isPid, isTmdbImageRef, MESSAGE_MAX_CHARS } from './social-v2-validation.js';

const notifySchema = z.strictObject({
  messages: z.boolean().optional(),
  requests: z.boolean().optional(),
  parties: z.boolean().optional(),
  friendStarts: z.boolean().optional(),
  vibrate: z.boolean().optional(),
  sound: z.boolean().optional(),
});

export const prefsPatchSchema = z.strictObject({
  activityVisibility: z.enum(['friends', 'favorites', 'nobody']).optional(),
  watchWith: z.enum(['open', 'ask', 'never']).optional(),
  libraryVisibility: z.enum(['friends', 'household', 'private']).optional(),
  messagesFrom: z.enum(['friends', 'favorites', 'household']).optional(),
  historyVisible: z.boolean().optional(),
  antiSpoiler: z.boolean().optional(),
  playbackSocial: z.enum(['all', 'messages', 'cinema']).optional(),
  notify: notifySchema.optional(),
});

export const relationSchema = z.strictObject({
  favorite: z.boolean().optional(),
  nickname: z.string().trim().max(32).nullable().optional(),
  muted: z.boolean().optional(),
  hideActivity: z.boolean().optional(),
});

export const reportSchema = z.strictObject({
  pid: z.string().max(64),
  reason: z.enum(['spam', 'harassment', 'other']),
  details: z.string().trim().max(500).optional(),
});

export const joinAnswerSchema = z.strictObject({
  accept: z.boolean(),
  partyId: z.string().regex(/^[A-Za-z0-9_-]{4,64}$/).optional(),
});

const CONTROL_CHARACTER = /\p{Cc}/u;
const hasControl = (text: string): boolean => [...text].some((ch) => CONTROL_CHARACTER.test(ch));

const GROUP_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isGroupId = (value: string): boolean => GROUP_ID.test(value);

export function parseConv(raw: string): ConvScope | undefined {
  if (raw.startsWith('dm:')) {
    const peer = raw.slice(3);
    return isPid(peer) ? { kind: 'dm', peer } : undefined;
  }
  if (raw.startsWith('g:')) {
    const id = raw.slice(2);
    return isGroupId(id) ? { kind: 'group', id } : undefined;
  }
  return undefined;
}

const plainText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !hasControl(value), 'text:control_char');

const TMDB_ID = z.number().int().positive().max(1_000_000_000);
const SEASON = z.number().int().min(0).max(10_000);
const EPISODE = z.number().int().min(0).max(10_000);
const POSITION = z.number().min(0).max(10_000_000);

const CLIP_MIN_SEC = 1;
const CLIP_MAX_SEC = 300;
const clipOk = (pos: number | undefined, end: number | undefined): boolean =>
  end === undefined || (pos !== undefined && end - pos >= CLIP_MIN_SEC && end - pos <= CLIP_MAX_SEC);
const MEDIA_TYPE = z.enum(['movie', 'series']);

const IMAGE_REF = z
  .string()
  .max(500)
  .refine(isTmdbImageRef, 'image:format');

const titleSchema = z.strictObject({
  type: MEDIA_TYPE,
  tmdbId: TMDB_ID,
  title: plainText(200),
  poster: IMAGE_REF.optional(),
  year: z.number().int().min(1870).max(2200).optional(),
  rating: z.number().min(0).max(5).optional(),
});

const momentSchema = z
  .strictObject({
    type: MEDIA_TYPE,
    tmdbId: TMDB_ID,
    season: SEASON.optional(),
    episode: EPISODE.optional(),
    title: plainText(200),
    pos: POSITION,
    end: POSITION.optional(),
    still: IMAGE_REF.optional(),
  })
  .refine((moment) => clipOk(moment.pos, moment.end), { message: 'end:range', path: ['end'] });

const partySchema = z.strictObject({
  partyId: z.string().regex(/^[A-Za-z0-9_-]{4,64}$/),
  title: plainText(200),
});

const pollSchema = z
  .strictObject({
    question: plainText(200),
    options: z.array(plainText(80)).min(2).max(6),
  })
  .refine((poll) => new Set(poll.options.map((option) => option.toLowerCase())).size === poll.options.length, 'options:duplicate');

const MESSAGE_KINDS = ['text', 'title', 'moment', 'party', 'poll'] as const;

export const convMessageSchema = z
  .strictObject({
    kind: z.enum(MESSAGE_KINDS),
    body: z.string().max(4000).optional(),
    title: titleSchema.optional(),
    moment: momentSchema.optional(),
    party: partySchema.optional(),
    poll: pollSchema.optional(),
    replyTo: z.string().regex(/^[A-Za-z0-9-]{1,64}$/).optional(),
  })
  .superRefine((input, ctx) => {
    for (const key of ['title', 'moment', 'party', 'poll'] as const) {
      const present = input[key] !== undefined;
      const expected = key === input.kind;
      if (present && !expected) ctx.addIssue({ code: 'custom', path: [key], message: 'kind:mismatch' });
      if (!present && expected) ctx.addIssue({ code: 'custom', path: [key], message: 'required' });
    }
  });

export function cleanConvBody(kind: MessageKind, raw: string): { body: string; issues: string[] } {
  if (kind === 'text') return cleanMessageBody(raw);
  const body = raw.trim();
  const issues: string[] = [];
  if ([...body].length > MESSAGE_MAX_CHARS) issues.push('body:too_long');
  if ([...body].some((ch) => CONTROL_CHARACTER.test(ch) && ch !== '\n')) issues.push('body:control_char');
  return { body, issues };
}

export const reactionSchema = z.strictObject({ emoji: z.string().min(1).max(64) });

export const voteSchema = z.strictObject({ optionId: z.string().regex(/^[A-Za-z0-9-]{1,64}$/) });

const GROUP_NAME = plainText(40);
const MEMBER_PID = z.string().max(64);

export const groupCreateSchema = z
  .strictObject({
    name: GROUP_NAME,
    members: z.array(MEMBER_PID).min(2).max(19),
  })
  .refine((input) => new Set(input.members).size === input.members.length, 'members:duplicate');

export const groupUpdateSchema = z
  .strictObject({
    name: GROUP_NAME.optional(),
    add: z.array(MEMBER_PID).min(1).max(19).optional(),
    remove: z.array(MEMBER_PID).min(1).max(19).optional(),
  })
  .superRefine((input, ctx) => {
    if (input.name === undefined && input.add === undefined && input.remove === undefined) {
      ctx.addIssue({ code: 'custom', path: ['name'], message: 'required' });
    }
    if (input.add !== undefined && new Set(input.add).size !== input.add.length) ctx.addIssue({ code: 'custom', path: ['add'], message: 'duplicate' });
    if (input.remove !== undefined && new Set(input.remove).size !== input.remove.length) {
      ctx.addIssue({ code: 'custom', path: ['remove'], message: 'duplicate' });
    }
    if (input.add !== undefined && input.remove !== undefined && input.add.some((pid) => input.remove?.includes(pid))) {
      ctx.addIssue({ code: 'custom', path: ['add'], message: 'overlap' });
    }
  });

const TITLE = z.string().trim().min(1).max(200);
const LIST_NAME = z.string().trim().min(1).max(40);
const PID = z.string().refine(isPid, 'pid:format');

const POSTER = z
  .string()
  .optional()
  .transform((value) => cleanPoster(value));

const RECIPIENT = z.union([z.strictObject({ pid: PID }), z.strictObject({ group: z.string().refine(isGroupId, 'group:format') })]);

export const shareSchema = z.strictObject({
  to: z.array(RECIPIENT).min(1).max(20),
  kind: z.enum(['title', 'moment']),
  title: titleSchema.optional(),
  moment: momentSchema.optional(),
  body: z.string().max(4000).optional(),
});

export const shareLinkSchema = z
  .strictObject({
    type: MEDIA_TYPE,
    tmdbId: TMDB_ID,
    title: TITLE.optional(),
    poster: POSTER,
    pos: POSITION.optional(),
    end: POSITION.optional(),
    withInvite: z.boolean(),
    note: z.string().max(400).optional(),
  })
  .refine((link) => clipOk(link.pos, link.end), { message: 'end:range', path: ['end'] });

export const SHARE_CODE = /^[A-Za-z0-9_-]{10,64}$/;

export const listCreateSchema = z.strictObject({
  name: LIST_NAME,
  members: z.array(PID).max(49).optional(),
});

export const listUpdateSchema = z.strictObject({
  name: LIST_NAME.optional(),
  add: z.array(PID).max(49).optional(),
  remove: z.array(PID).max(49).optional(),
});

export const listItemSchema = z.strictObject({
  type: MEDIA_TYPE,
  tmdbId: TMDB_ID,
  title: TITLE,
  poster: POSTER,
});

export const LIST_ID = /^[A-Za-z0-9-]{1,64}$/;

export const listItemKeySchema = z.strictObject({
  type: MEDIA_TYPE,
  tmdbId: z
    .string()
    .regex(/^[1-9]\d{0,8}$/)
    .transform(Number),
});

export function cleanShareNote(raw: string | undefined): { note?: string; issues: string[] } {
  if (raw === undefined || raw.trim() === '') return { issues: [] };
  const cleaned = cleanNoteBody('text', raw);
  return cleaned.issues.length > 0 ? { issues: cleaned.issues } : { note: cleaned.body, issues: [] };
}
