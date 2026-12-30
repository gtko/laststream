import type { RawStream } from '../types.js';
import type { FetchFn } from '../sources/http.js';
import { fetchTorrent, TORRENT_FETCH_TIMEOUT_MS, type FetchedTorrent, type TorrentCache } from './fetch-torrent.js';

export const ENRICH_CONCURRENCY = 12;

export interface EnrichOptions {
  fetch?: FetchFn;
  topN: number;
  guidOf?: (stream: RawStream) => string | undefined;
  timeoutMs?: number;
  cache?: TorrentCache;
  budgetMs?: number;
}

interface Candidate {
  index: number;
  url: string;
  guid: string | undefined;
}

async function runLimited<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      if (item !== undefined) await task(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
}

function applyTorrent(stream: RawStream, fetched: FetchedTorrent): RawStream {
  if (fetched.kind === 'magnet') return { ...stream, infoHash: fetched.infoHash };
  return {
    ...stream,
    infoHash: fetched.infoHash,
    privateTorrent: fetched.private,
    packFiles: fetched.files.map((file) => ({ idx: file.idx, name: file.path, size: file.size })),
  };
}

export async function resolveInfoHashes(streams: RawStream[], opts: EnrichOptions): Promise<RawStream[]> {
  const limit = Number.isFinite(opts.topN) ? Math.max(0, Math.floor(opts.topN)) : 0;
  const candidates: Candidate[] = [];
  streams.forEach((stream, index) => {
    if (stream.infoHash !== undefined || stream.downloadUrl === undefined) return;
    candidates.push({
      index,
      url: stream.downloadUrl,
      guid: opts.guidOf === undefined ? stream.guid : opts.guidOf(stream),
    });
  });

  const out = [...streams];
  const deadline = opts.budgetMs === undefined ? undefined : Date.now() + opts.budgetMs;
  const work = runLimited(candidates.slice(0, limit), ENRICH_CONCURRENCY, async (candidate) => {
    const stream = streams[candidate.index];
    if (stream === undefined) return;
    const left = deadline === undefined ? undefined : deadline - Date.now();
    if (left !== undefined && left <= 0) return;
    const requested = opts.timeoutMs ?? TORRENT_FETCH_TIMEOUT_MS;
    try {
      const fetched = await fetchTorrent(candidate.url, {
        fetch: opts.fetch,
        timeoutMs: left === undefined ? opts.timeoutMs : Math.min(requested, left),
        cache: opts.cache,
        guid: candidate.guid,
      });
      out[candidate.index] = applyTorrent(stream, fetched);
    } catch {
    }
  });
  if (deadline === undefined) {
    await work;
    return out;
  }
  await withinBudget(work, deadline - Date.now());
  return [...out];
}

async function withinBudget(work: Promise<void>, budgetMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, budgetMs);
  });
  try {
    await Promise.race([work.catch(() => undefined), expired]);
  } finally {
    clearTimeout(timer);
  }
}
