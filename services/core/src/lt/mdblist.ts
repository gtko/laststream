import { LtError, type LtContext } from './context.js';
import { mdblistAdmission, mdblistOpenBreaker } from './mdblist-guard.js';
import { ratingsTtlFor } from './meta-policy.js';
import { MdbRateLimited, mdblistFetch, mdblistTarget, type MdbRatings } from './providers.js';

const NEGATIVE_SECONDS = 120;
const NEGATIVE_NOT_FOUND_SECONDS = 600;

export interface MdbResponse extends MdbRatings {
  unavailable?: true;
  retryAfter?: number;
  expiresAt?: number;
}

const EMPTY: MdbRatings = {
  ratings: { imdb: null, rottentomatoes: null, rottentomatoes_audience: null, metacritic: null, letterboxd: null, tmdb: null, trakt: null },
  score: null,
};

const degraded = (retryAfterMs: number): MdbResponse => ({ ...EMPTY, unavailable: true, retryAfter: Math.max(1, Math.ceil(retryAfterMs / 1000)) });

export function ratingsTtlSeconds(released: string | null, now: number = Date.now()): number {
  return Math.round(ratingsTtlFor(released, now) / 1000);
}

function isRatings(value: unknown): value is MdbRatings {
  return typeof value === 'object' && value !== null && 'ratings' in value && 'score' in value;
}

function memoryFor(expiresAt: number | undefined): number {
  if (typeof expiresAt !== 'number') return 5 * 60e3;
  return Math.max(1000, Math.min(5 * 60e3, expiresAt - Date.now()));
}

interface Loaded {
  body: MdbResponse;
  memoryMs: number;
}

async function load(ctx: LtContext, apiKey: string, type: string, id: string, kvKey: string): Promise<Loaded> {
  const kv = ctx.state.mdbKv;
  const stored = await kv.get(`r2:${kvKey}`).catch(() => undefined);
  if (stored !== undefined) {
    try {
      const parsed: unknown = JSON.parse(stored);
      if (isRatings(parsed)) return { body: parsed, memoryMs: memoryFor((parsed as MdbResponse).expiresAt) };
    } catch {
    }
  }
  const failed = await kv.get(`n:${kvKey}`).catch(() => undefined);
  if (failed !== undefined) throw new LtError(502, failed, 'mdblist', 'mdblist');
  const refusal = await mdblistAdmission(ctx);
  if (refusal !== undefined) return { body: degraded(refusal.waitMs), memoryMs: refusal.memoryMs };
  try {
    const { ratings, released } = await mdblistFetch(ctx, apiKey, type, id);
    const seconds = ratingsTtlSeconds(released);
    const body: MdbResponse = { ...ratings, expiresAt: Date.now() + seconds * 1000 };
    await kv.set(`r2:${kvKey}`, JSON.stringify(body), seconds).catch(() => undefined);
    return { body, memoryMs: memoryFor(body.expiresAt) };
  } catch (err) {
    if (err instanceof MdbRateLimited) {
      const opened = await mdblistOpenBreaker(ctx, err.retryAfterMs);
      return { body: degraded(opened.waitMs), memoryMs: opened.memoryMs };
    }
    if (err instanceof LtError && err.status !== 404 && err.code !== 'upstream_401' && err.code !== 'upstream_403') {
      await kv.set(`n:${kvKey}`, err.code, err.code === 'upstream_404' ? NEGATIVE_NOT_FOUND_SECONDS : NEGATIVE_SECONDS).catch(() => undefined);
    }
    throw err;
  }
}

export async function mdblistCached(ctx: LtContext, apiKey: string, type: string, id: string): Promise<MdbResponse> {
  const target = mdblistTarget(type, id);
  const kvKey = `${target.source}:${target.mdbType}:${target.id}`;
  const loaded = await ctx.state.cache.get<Loaded>(
    `mdbx:${kvKey}`,
    (value) => value.memoryMs,
    () => load(ctx, apiKey, type, id, kvKey),
  );
  return loaded.body;
}

export async function sharedRatings(ctx: LtContext, apiKey: string, type: string, id: string): Promise<{ ratings: MdbRatings; expiresAt?: number }> {
  const got = await mdblistCached(ctx, apiKey, type, id);
  if (got.unavailable === true) throw new LtError(503, 'mdblist_unavailable', 'mdblist');
  return { ratings: { ratings: got.ratings, score: got.score }, ...(got.expiresAt === undefined ? {} : { expiresAt: got.expiresAt }) };
}

export function sharedTtl(expiresAt: number | undefined, now: number): number | undefined {
  return expiresAt !== undefined && expiresAt > now ? Math.max(60e3, expiresAt - now) : undefined;
}
