import { connectShell, isShellEnvironment, type ShellTransport } from '../player/shell';
import { DownloadError, type DownloadErrorCode, type DownloadSink, type DownloadStore } from './types';

type GetShell = () => Promise<ShellTransport | null>;
type ShellSource = ShellTransport | GetShell;

type Reply = Record<string, unknown>;

const CALL_TIMEOUT_MS = 30_000;
const METHOD_TIMEOUT_MS: Record<string, number> = {
  'download-write': 120_000,
  'download-remove': 120_000,
  'download-finalize': 15 * 60_000,
};
const ORPHAN_WAIT_MS = 60_000;
const PICK_TIMEOUT_MS = 10 * 60_000;
const PROBE_TIMEOUT_MS = 2_500;
const BASE64_STEP = 0x8000;

const REPLIES = [
  'download-folder-get',
  'download-folder-pick',
  'download-folder-reveal',
  'download-open',
  'download-write',
  'download-truncate',
  'download-size',
  'download-finalize',
  'download-path',
  'download-remove',
  'download-usage',
] as const;

interface Pending {
  method: string;
  resolve(payload: unknown): void;
}

interface Bridge {
  pending: Pending | null;
  orphans: Map<string, number>;
  waiters: Set<() => void>;
  paths: Map<string, string>;
  queue: Promise<unknown>;
}

const bridges = new WeakMap<ShellTransport, Bridge>();

function onReply(b: Bridge, name: string, payload: unknown): void {
  const p = b.pending;
  if (p && p.method === name) {
    b.pending = null;
    p.resolve(payload);
    return;
  }
  const late = b.orphans.get(name) ?? 0;
  if (late > 0) {
    if (late === 1) b.orphans.delete(name);
    else b.orphans.set(name, late - 1);
    for (const wake of [...b.waiters]) wake();
  }
}

function bridgeOf(t: ShellTransport): Bridge {
  const known = bridges.get(t);
  if (known) return known;
  const b: Bridge = { pending: null, orphans: new Map(), waiters: new Set(), paths: new Map(), queue: Promise.resolve() };
  for (const name of REPLIES) t.on(name, (payload) => onReply(b, name, payload));
  bridges.set(t, b);
  return b;
}

const timeoutError = (cause: string): DownloadError => new DownloadError('store_timeout', false, cause);

function orphansCleared(b: Bridge, method: string): Promise<boolean> {
  if (!b.orphans.has(method)) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    const done = (ok: boolean): void => {
      clearTimeout(timer);
      b.waiters.delete(check);
      resolve(ok);
    };
    const check = (): void => {
      if (!b.orphans.has(method)) done(true);
    };
    const timer = setTimeout(() => done(false), ORPHAN_WAIT_MS);
    b.waiters.add(check);
  });
}

export function call(
  t: ShellTransport,
  method: string,
  params?: object,
  timeoutMs = METHOD_TIMEOUT_MS[method] ?? CALL_TIMEOUT_MS,
): Promise<unknown> {
  const b = bridgeOf(t);
  const run = async (): Promise<unknown> => {
    if (!(await orphansCleared(b, method))) throw timeoutError('orphan');
    return new Promise<unknown>((resolve, reject) => {
      const pending: Pending = {
        method,
        resolve: (payload) => {
          clearTimeout(timer);
          resolve(payload);
        },
      };
      const timer = setTimeout(() => {
        if (b.pending !== pending) return;
        b.pending = null;
        b.orphans.set(method, (b.orphans.get(method) ?? 0) + 1);
        reject(timeoutError('timeout'));
      }, timeoutMs);
      b.pending = pending;
      try {
        t.send(method, params);
      } catch {
        clearTimeout(timer);
        b.pending = null;
        reject(new DownloadError('store_failed', false));
      }
    });
  };
  const result = b.queue.then(run);
  b.queue = result.catch(() => undefined);
  return result;
}

const codeOf = (raw: unknown): string | undefined => {
  const c = (raw as Reply | null)?.code;
  return typeof c === 'string' ? c : undefined;
};

const SHELL_CODES: Record<string, DownloadErrorCode> = { store_full: 'store_full', io: 'store_denied', no_folder: 'store_folder' };

function failure(raw: unknown): DownloadError {
  const code = codeOf(raw);
  return new DownloadError((code !== undefined && SHELL_CODES[code]) || 'store_failed', false, code);
}

function expectOk(raw: unknown): Reply {
  const r = (raw ?? null) as Reply | null;
  if (r && typeof r === 'object' && r.ok === true) return r;
  throw failure(raw);
}

function numberField(r: Reply, key: string): number {
  const v = r[key];
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw new DownloadError('store_failed', false);
  return v;
}

const sizeOf = (raw: unknown): number => numberField(expectOk(raw), 'size');

const MAX_FILE_ID = 128;

export function shellFileId(id: string): string {
  const fid = `dl-${id.replace(/[^a-z0-9.-]/g, (c) => `_${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}`;
  if (fid.length > MAX_FILE_ID) throw new DownloadError('store_failed', false);
  return fid;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_STEP) binary += String.fromCharCode(...bytes.subarray(i, i + BASE64_STEP));
  return btoa(binary);
}

function withDeadline<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

const defaultShell: GetShell = () => (isShellEnvironment() ? connectShell() : Promise.resolve(null));

export async function webviewOf(getShell: GetShell = defaultShell): Promise<ShellTransport> {
  let t: ShellTransport | null;
  try {
    t = await getShell();
  } catch {
    throw new DownloadError('store_failed', false);
  }
  if (!t || t.kind !== 'webview2') throw new DownloadError('store_failed', false);
  return t;
}

export function createShellDownloadStore(source: ShellSource = defaultShell): DownloadStore {
  const getShell: GetShell = typeof source === 'function' ? source : async () => source;
  const ready = (): Promise<ShellTransport> => webviewOf(getShell);

  const sinkFor = (t: ShellTransport, id: string, finalized: boolean): DownloadSink => {
    let done = finalized;
    const writable = (): void => {
      if (done) throw new DownloadError('store_failed', false);
    };
    return {
      size: async () => sizeOf(await call(t, 'download-size', { id: shellFileId(id) })),
      async write(offset, chunk) {
        writable();
        expectOk(await call(t, 'download-write', { id: shellFileId(id), offset, data: toBase64(chunk) }));
      },
      async truncate(len) {
        writable();
        expectOk(await call(t, 'download-truncate', { id: shellFileId(id), len }));
      },
      async finalize() {
        if (done) return;
        const r = expectOk(await call(t, 'download-finalize', { id: shellFileId(id) }));
        done = true;
        if (typeof r.path === 'string') bridgeOf(t).paths.set(id, r.path);
      },
      close: async () => undefined,
    };
  };

  return {
    async open(id) {
      const t = await ready();
      const r = expectOk(await call(t, 'download-open', { id: shellFileId(id) }));
      return sinkFor(t, id, r.finalized === true);
    },
    async size(id) {
      return sizeOf(await call(await ready(), 'download-size', { id: shellFileId(id) }));
    },
    async remove(id) {
      const t = await ready();
      expectOk(await call(t, 'download-remove', { id: shellFileId(id) }));
      bridgeOf(t).paths.delete(id);
    },
    async usage() {
      const r = expectOk(await call(await ready(), 'download-usage'));
      return { used: numberField(r, 'used'), available: typeof r.available === 'number' ? r.available : undefined };
    },
  };
}

export async function getShellDownloadPath(id: string, getShell: GetShell = defaultShell): Promise<string | null> {
  const t = await webviewOf(getShell);
  const known = bridgeOf(t).paths.get(id);
  if (known !== undefined) return known;
  const raw = await call(t, 'download-path', { id: shellFileId(id) });
  if (codeOf(raw) === 'not_found') return null;
  const path = expectOk(raw).path;
  if (typeof path !== 'string') throw new DownloadError('store_failed', false);
  return path;
}

export async function getShellDownloadFolder(getShell: GetShell = defaultShell): Promise<{ path: string; isDefault: boolean }> {
  const r = expectOk(await call(await webviewOf(getShell), 'download-folder-get'));
  if (typeof r.path !== 'string') throw new DownloadError('store_failed', false);
  return { path: r.path, isDefault: r.isDefault === true };
}

export async function pickShellDownloadFolder(getShell: GetShell = defaultShell): Promise<string | null> {
  const r = expectOk(await call(await webviewOf(getShell), 'download-folder-pick', undefined, PICK_TIMEOUT_MS));
  return typeof r.path === 'string' ? r.path : null;
}

export async function isShellDownloadStoreAvailable(getShell: GetShell = defaultShell): Promise<boolean> {
  let t: ShellTransport | null;
  try {
    t = await getShell();
  } catch {
    return false;
  }
  if (!t || t.kind !== 'webview2') return false;
  const answered = call(t, 'download-folder-get', undefined, PROBE_TIMEOUT_MS).then(
    (raw) => (raw as Reply | null)?.ok === true,
    () => false,
  );
  return withDeadline(answered, PROBE_TIMEOUT_MS, false);
}
