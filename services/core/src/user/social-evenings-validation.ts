import { z } from 'zod';
import { isValidTimeZone } from './evening-recurrence.js';
import { MAX_EVENING_PAGE } from './social-evenings-store.js';

const TITLE_MAX = 80;
const MAX_GUESTS = 19;
const MAX_DATE_MS = 8.64e15;
const EVENING_PAGE_DEFAULT = 20;

const TITLE = z
  .string()
  .trim()
  .min(1)
  .refine((value) => [...value].length <= TITLE_MAX, 'title:too_long');
const INSTANT = z.number().int().min(-MAX_DATE_MS).max(MAX_DATE_MS);
const GUEST_PID = z.string().max(64);
const SCOPE = z.enum(['occurrence', 'series']);
const ANSWER = z.enum(['yes', 'maybe', 'no']);

const RECURRENCE = z.strictObject({
  freq: z.literal('weekly'),
  interval: z.union([z.literal(1), z.literal(2)]),
  until: INSTANT.optional(),
});

export const eveningCreateSchema = z.strictObject({
  title: TITLE,
  startsAt: INSTANT,
  tz: z
    .string()
    .max(64)
    .refine((value) => isValidTimeZone(value), 'tz:invalid'),
  guests: z.array(GUEST_PID).max(MAX_GUESTS),
  recurrence: RECURRENCE.optional(),
});

export const eveningUpdateSchema = z
  .strictObject({
    title: TITLE.optional(),
    startsAt: INSTANT.optional(),
    scope: SCOPE,
  })
  .refine((body) => body.title !== undefined || body.startsAt !== undefined, 'body:empty');

export const eveningGuestsSchema = z.strictObject({ pids: z.array(GUEST_PID).min(1).max(MAX_GUESTS) });

export const eveningResponseSchema = z.strictObject({ response: ANSWER });

export const eveningLeaveSchema = z.strictObject({ scope: SCOPE });

export const eveningListQuery = z.strictObject({
  scope: z
    .enum(['upcoming', 'past', 'invites'])
    .optional()
    .transform((value) => value ?? 'upcoming'),
  cursor: z.string().min(1).max(100).optional(),
  limit: z
    .string()
    .regex(/^\d{1,3}$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(MAX_EVENING_PAGE))
    .optional()
    .transform((value) => value ?? EVENING_PAGE_DEFAULT),
});

export const eveningDeleteQuery = z.strictObject({
  scope: SCOPE.optional().transform((value) => value ?? 'occurrence'),
});

export type EveningUpdateBody = z.output<typeof eveningUpdateSchema>;

const EVENING_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isEveningId(value: string): boolean {
  return EVENING_ID.test(value);
}
