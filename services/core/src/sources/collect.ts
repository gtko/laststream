import type { Config } from '../config/schema.js';
import type { ContentRef, RawStream } from '../types.js';
import { SourceError, type HttpOptions } from './http.js';
import { createHash } from 'node:crypto';
import { fetchUpstream } from './upstream.js';
import { deviceFetchEntry, type DeviceFetchEntry } from './device-fetch.js';

export const COLLECT_BUDGET_MS = 25_000;
export const COLLECT_SOFT_MS = 4_000;

export interface SourceErrorEntry {
  source: string;
  error: string;
}

export interface CollectResult {
  streams: RawStream[];
  errors: SourceErrorEntry[];
  pending?: string[];
  deviceFetch?: DeviceFetchEntry[];
  settled?: Promise<void>;
}

export interface CollectOptions extends HttpOptions {
  budgetMs?: number;
  softMs?: number;
  reuseFailed?: boolean;
}

interface SourceOutcome {
  streams: RawStream[];
  pending: string[];
  settled?: Promise<void>;
}

type SourceConfig = Config['sources'][number];

const SOURCE_MARGIN_MS = 500;

interface UpstreamTask {
  settled: boolean;
  expiresAt: number;
  streams?: RawStream[];
  error?: unknown;
  done: Promise<void>;
}

const UPSTREAM_SOFT_MS = 6_000;
const UPSTREAM_TASK_TTL_MS = 5 * 60 * 1_000;
const UPSTREAM_FAILED_TTL_MS = 60 * 1_000;
const UPSTREAM_EMPTY_TTL_MS = 60 * 1_000;
const upstreamTasks = new Map<string, UpstreamTask>();

export function clearUpstreamTasks(): void {
  upstreamTasks.clear();
}

async function searchUpstreamSoft(
  source: Extract<SourceConfig, { type: 'upstream' }>,
  ref: ContentRef,
  opts: CollectOptions,
): Promise<SourceOutcome> {
  const key = createHash('sha256').update(`${source.url}\0${ref.type}\0${ref.id}`).digest('hex');
  const now = Date.now();
  let task = upstreamTasks.get(key);
  if (task === undefined || (task.settled && (task.expiresAt <= now || (task.error !== undefined && opts.reuseFailed !== true)))) {
    for (const [k, t] of upstreamTasks) if (t.settled && t.expiresAt <= now) upstreamTasks.delete(k);
    const fresh: UpstreamTask = { settled: false, expiresAt: 0, done: Promise.resolve() };
    fresh.done = fetchUpstream(source, ref, { ...opts, timeoutMs: opts.timeoutMs ?? opts.budgetMs ?? COLLECT_BUDGET_MS }).then(
      (streams) => {
        fresh.streams = streams;
        fresh.expiresAt = Date.now() + (streams.length === 0 ? UPSTREAM_EMPTY_TTL_MS : UPSTREAM_TASK_TTL_MS);
        fresh.settled = true;
      },
      (error: unknown) => {
        fresh.error = error;
        fresh.expiresAt = Date.now() + UPSTREAM_FAILED_TTL_MS;
        fresh.settled = true;
      },
    );
    upstreamTasks.set(key, fresh);
    task = fresh;
  }
  const current = task;
  if (opts.softMs === undefined) await current.done;
  else {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, Math.max(opts.softMs ?? 0, UPSTREAM_SOFT_MS));
    });
    try {
      await Promise.race([current.done, expired]);
    } finally {
      clearTimeout(timer);
    }
  }
  if (!current.settled) return { streams: [], pending: [source.name], settled: current.done };
  if (current.error !== undefined) throw current.error;
  return { streams: current.streams ?? [], pending: [] };
}

const streamKey = (stream: RawStream): string | undefined =>
  stream.infoHash !== undefined ? `${stream.infoHash.toLowerCase()}:${stream.fileIdx ?? ''}` : stream.url;

async function searchWithAltIds(
  source: Extract<SourceConfig, { type: 'upstream' }>,
  ref: ContentRef,
  opts: CollectOptions,
): Promise<SourceOutcome> {
  const main = searchUpstreamSoft(source, ref, opts);
  const alts = (ref.altIds ?? []).map((id) => {
    const { altIds: _altIds, ...plain } = ref;
    return searchUpstreamSoft(source, { ...plain, id }, opts).then(
      (outcome) => ({ id, outcome }),
      () => undefined,
    );
  });
  const [outcome, ...extra] = await Promise.all([main, ...alts]);
  const seen = new Set(outcome.streams.map(streamKey).filter((key) => key !== undefined));
  const streams = [...outcome.streams];
  const pending = new Set(outcome.pending);
  const background = outcome.settled === undefined ? [] : [outcome.settled];
  for (const alt of extra) {
    if (alt === undefined) continue;
    const altEpisode = Number(alt.id.split(':')[2]);
    for (const stream of alt.outcome.streams) {
      const key = streamKey(stream);
      if (key !== undefined && seen.has(key)) continue;
      if (key !== undefined) seen.add(key);
      streams.push({ ...stream, altEpisode });
    }
    for (const name of alt.outcome.pending) pending.add(name);
    if (alt.outcome.settled !== undefined) background.push(alt.outcome.settled.catch(() => undefined));
  }
  const merged: SourceOutcome = { streams, pending: [...pending] };
  if (background.length > 0) merged.settled = Promise.all(background).then(() => undefined);
  return merged;
}

export function mergeIndexerCopies(streams: RawStream[]): RawStream[] {
  const firstByHash = new Map<string, RawStream>();
  const merged: RawStream[] = [];
  for (const stream of streams) {
    const hash = stream.indexers !== undefined && stream.infoHash !== undefined ? stream.infoHash.toLowerCase() : undefined;
    if (hash === undefined || stream.indexers === undefined) {
      merged.push(stream);
      continue;
    }
    const first = firstByHash.get(hash);
    if (first === undefined) {
      const copy: RawStream = { ...stream, indexers: [...new Set(stream.indexers)] };
      firstByHash.set(hash, copy);
      merged.push(copy);
      continue;
    }
    first.indexers = [...new Set([...(first.indexers ?? []), ...stream.indexers])];
    if (stream.sourcePriority !== undefined) {
      first.sourcePriority = Math.min(first.sourcePriority ?? Number.MAX_SAFE_INTEGER, stream.sourcePriority);
    }
  }
  return merged;
}

function bounded(work: Promise<SourceOutcome>, name: string, budgetMs: number | undefined): Promise<SourceOutcome> {
  if (budgetMs === undefined) return work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new SourceError(`Source "${name}" : délai dépassé (${budgetMs} ms)`, true)), budgetMs);
  });
  return Promise.race([work, expired]).finally(() => clearTimeout(timer));
}

export async function collectStreams(config: Config, ref: ContentRef, opts: CollectOptions = {}): Promise<CollectResult> {
  const active = config.sources.flatMap((source, priority) =>
    source.type === 'upstream' && source.enabled !== false ? [{ source, priority }] : [],
  );
  const inner: CollectOptions =
    opts.budgetMs === undefined ? opts : { ...opts, budgetMs: Math.max(0, opts.budgetMs - SOURCE_MARGIN_MS) };
  const runs = active.map(({ source }) => bounded(searchWithAltIds(source, ref, inner), source.name, opts.budgetMs));
  const settled = await Promise.allSettled(runs);

  const streams: RawStream[] = [];
  const errors: SourceErrorEntry[] = [];
  const pending: string[] = [];
  const background: Promise<void>[] = [];
  const deviceFetch: DeviceFetchEntry[] = [];
  settled.forEach((result, index) => {
    const entry = active[index];
    const source = entry?.source.name ?? 'inconnue';
    if (result.status === 'fulfilled') {
      const priority = entry?.priority;
      streams.push(
        ...result.value.streams.map((stream) => ({
          ...stream,
          ...(priority === undefined ? {} : { sourcePriority: priority }),
        })),
      );
      pending.push(...result.value.pending);
      if (result.value.settled !== undefined) background.push(result.value.settled);
      return;
    }
    const error =
      result.reason instanceof SourceError ? result.reason.message : `Source "${source}" : erreur inattendue`;
    errors.push({ source, error });
    if (entry !== undefined && result.reason instanceof SourceError && result.reason.blocked) {
      const device = deviceFetchEntry(entry.source, ref);
      if (device !== undefined) deviceFetch.push(device);
    }
  });
  const collected: CollectResult = { streams: mergeIndexerCopies(streams), errors };
  if (pending.length > 0) collected.pending = pending;
  if (deviceFetch.length > 0) collected.deviceFetch = deviceFetch;
  if (background.length > 0) collected.settled = Promise.all(background).then(() => undefined);
  return collected;
}
