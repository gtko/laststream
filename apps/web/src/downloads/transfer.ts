import { DownloadError, MAX_FULL_BODY_BYTES, type HttpFn, type TransferParams, type TransferProgress } from './types';

type HttpResponse = Awaited<ReturnType<HttpFn>>;
type Finished = TransferProgress & { done: true };

const CONTENT_RANGE = /^bytes (\d+)-(\d+)\/(\d+|\*)$/;
const UNSATISFIED_RANGE = /^bytes \*\/(\d+)$/;
const LINK_EXPIRED_STATUS = new Set([401, 403, 404, 410]);

function assertNotCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw new DownloadError('cancelled', false);
}

async function store<T>(op: () => Promise<T>): Promise<T> {
  try {
    return await op();
  } catch (err) {
    if (err instanceof DownloadError) throw err;
    throw new DownloadError('store_failed', false, err);
  }
}

async function send(p: TransferParams, headers: Record<string, string>): Promise<HttpResponse> {
  assertNotCancelled(p.signal);
  let res: HttpResponse;
  try {
    res = await p.http({ url: p.url, method: 'GET', headers, signal: p.signal });
  } catch {
    assertNotCancelled(p.signal);
    throw new DownloadError('network', true);
  }
  assertNotCancelled(p.signal);
  return res;
}

const isHtml = (res: HttpResponse): boolean => (res.headers['content-type'] ?? '').toLowerCase().includes('text/html');

function parseContentRange(value: string | undefined): { start: number; last: number; total?: number } | null {
  const m = CONTENT_RANGE.exec(value ?? '');
  if (!m) return null;
  return { start: Number(m[1]), last: Number(m[2]), total: m[3] === '*' ? undefined : Number(m[3]) };
}

export async function fetchChunks(p: TransferParams): Promise<Finished> {
  const { sink, chunkSize, onProgress } = p;
  let bytesTotal = p.bytesTotal;
  let etag = p.etag;
  let lastModified: string | undefined;
  let restarted = false;

  assertNotCancelled(p.signal);
  let offset = await store(() => sink.size());
  if (bytesTotal !== undefined && offset > bytesTotal) {
    await store(() => sink.truncate(0));
    offset = 0;
  }

  const restartFromZero = async (): Promise<void> => {
    if (restarted) throw new DownloadError('range_mismatch', false);
    restarted = true;
    await store(() => sink.truncate(0));
    offset = 0;
    bytesTotal = undefined;
    etag = undefined;
    lastModified = undefined;
  };

  const finished = (): Finished => ({ bytesDone: offset, bytesTotal, etag, lastModified, done: true });

  while (bytesTotal === undefined || offset < bytesTotal) {
    const end = bytesTotal === undefined ? offset + chunkSize - 1 : Math.min(offset + chunkSize, bytesTotal) - 1;
    const res = await send(p, { Range: `bytes=${offset}-${end}` });

    if ((res.status === 200 || res.status === 206) && isHtml(res)) throw new DownloadError('link_expired', true);
    if (LINK_EXPIRED_STATUS.has(res.status)) throw new DownloadError('link_expired', true);
    if (res.status === 429 || res.status >= 500) throw new DownloadError('network', true);

    if (res.status === 416) {
      const unsatisfied = UNSATISFIED_RANGE.exec(res.headers['content-range'] ?? '');
      if (bytesTotal !== undefined || unsatisfied === null || Number(unsatisfied[1]) !== offset) {
        await restartFromZero();
        continue;
      }
      bytesTotal = offset;
      return finished();
    }

    if (res.status === 206) {
      const range = parseContentRange(res.headers['content-range']);
      const resEtag = res.headers.etag;
      const valid =
        range !== null &&
        range.start === offset &&
        range.last >= range.start &&
        res.body.length === range.last - range.start + 1 &&
        (range.total === undefined ||
          (range.last < range.total && (bytesTotal === undefined || range.total === bytesTotal))) &&
        (etag === undefined || resEtag === undefined || resEtag === etag);
      if (range === null || !valid) {
        await restartFromZero();
        continue;
      }
      bytesTotal ??= range.total;
      etag ??= resEtag;
      lastModified ??= res.headers['last-modified'];
      await store(() => sink.write(offset, res.body));
      offset += res.body.length;
      await onProgress({ bytesDone: offset, bytesTotal, etag, lastModified });
      if (bytesTotal === undefined && res.body.length < chunkSize) bytesTotal = offset;
      continue;
    }

    if (res.status === 200) {
      const declared = Number(res.headers['content-length']);
      if (res.body.length > MAX_FULL_BODY_BYTES || declared > MAX_FULL_BODY_BYTES) {
        throw new DownloadError('content', false);
      }
      if (offset > 0) await store(() => sink.truncate(0));
      offset = 0;
      bytesTotal = res.body.length;
      etag = res.headers.etag;
      lastModified = res.headers['last-modified'];
      if (bytesTotal > 0) {
        await store(() => sink.write(0, res.body));
        offset = bytesTotal;
        await onProgress({ bytesDone: offset, bytesTotal, etag, lastModified });
      }
      return finished();
    }

    throw new DownloadError('content', false);
  }

  return finished();
}
