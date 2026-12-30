import { DownloadError } from './types';
import { t as tr } from '../i18n';

type PermissionMode = { mode: 'readwrite' };
type PermissionState = 'granted' | 'denied' | 'prompt';

interface WritableLike {
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort?(reason?: unknown): Promise<void>;
}

interface FileHandleLike {
  createWritable(): Promise<WritableLike>;
}

export interface FolderHandle {
  readonly kind: 'directory';
  readonly name: string;
  queryPermission?(d: PermissionMode): Promise<PermissionState>;
  requestPermission?(d: PermissionMode): Promise<PermissionState>;
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<FileHandleLike>;
  removeEntry?(name: string): Promise<void>;
}

type DirectoryPicker = (opts?: { id?: string; mode?: 'readwrite'; startIn?: string }) => Promise<FolderHandle>;

const RW: PermissionMode = { mode: 'readwrite' };

function picker(): DirectoryPicker | null {
  try {
    const w = globalThis as unknown as { showDirectoryPicker?: DirectoryPicker; isSecureContext?: boolean };
    return typeof w.showDirectoryPicker === 'function' && w.isSecureContext !== false ? w.showDirectoryPicker.bind(globalThis) : null;
  } catch {
    return null;
  }
}

export function folderPickerSupported(): boolean {
  return picker() !== null;
}

const DB_NAME = 'laststream-save-folder';
const STORE = 'handles';
const KEY = 'folder';

let cached: FolderHandle | null | undefined;

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function withStore<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest, fallback: T): Promise<T> {
  const db = await openDb();
  if (!db) return fallback;
  try {
    return await new Promise<T>((resolve) => {
      try {
        const req = op(db.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve((mode === 'readonly' ? req.result : fallback) as T);
        req.onerror = () => resolve(fallback);
      } catch {
        resolve(fallback);
      }
    });
  } finally {
    db.close();
  }
}

const isFolder = (h: unknown): h is FolderHandle =>
  typeof h === 'object' && h !== null && (h as FolderHandle).kind === 'directory' && typeof (h as FolderHandle).getFileHandle === 'function';

export async function getSaveFolder(): Promise<FolderHandle | null> {
  if (cached !== undefined) return cached;
  const raw = await withStore<unknown>('readonly', (s) => s.get(KEY), null);
  cached = isFolder(raw) ? raw : null;
  return cached;
}

export async function saveFolderName(): Promise<string | null> {
  return (await getSaveFolder())?.name ?? null;
}

export async function pickSaveFolder(): Promise<FolderHandle | null> {
  const pick = picker();
  if (!pick) return null;
  let handle: FolderHandle;
  try {
    handle = await pick({ id: 'laststream-downloads', mode: 'readwrite', startIn: 'downloads' });
  } catch {
    return null;
  }
  cached = handle;
  await withStore('readwrite', (s) => s.put(handle, KEY), undefined);
  return handle;
}

export async function forgetSaveFolder(): Promise<void> {
  cached = null;
  await withStore('readwrite', (s) => s.delete(KEY), undefined);
}

export async function folderWritable(h: FolderHandle, ask: boolean): Promise<boolean> {
  try {
    const now = h.queryPermission ? await h.queryPermission(RW) : 'granted';
    if (now === 'granted') return true;
    if (!ask || !h.requestPermission) return false;
    return (await h.requestPermission(RW)) === 'granted';
  } catch {
    return false;
  }
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

export function safeFileName(name: string | undefined, fallback: string): string {
  const clean = (s: string): string =>
    s
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\s+(\.[a-z0-9]{1,5})$/i, '$1')
      .replace(/^[.\s]+|[.\s]+$/g, '');
  let out = clean(name ?? '');
  if (!out || RESERVED.test(out)) out = clean(fallback) || 'video';
  if (RESERVED.test(out)) out = '_' + out;
  if (out.length > 150) {
    const dot = out.lastIndexOf('.');
    const ext = dot > 0 && out.length - dot <= 6 ? out.slice(dot) : '';
    out = out.slice(0, 150 - ext.length).trimEnd() + ext;
  }
  return out;
}

export class CorsBlockedError extends Error {
  constructor() {
    super('cors_blocked');
    this.name = 'CorsBlockedError';
  }
}

export interface FolderWriteOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number | null) => void;
}

async function freeFileName(folder: FolderHandle, name: string): Promise<string> {
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 1; i <= 99; i++) {
    const candidate = i === 1 ? name : `${base} (${i})${ext}`;
    try {
      await folder.getFileHandle(candidate);
    } catch (err) {
      if ((err as { name?: string } | null)?.name === 'NotFoundError') return candidate;
    }
  }
  throw new DownloadError('store_failed', false);
}

export async function writeToFolder(folder: FolderHandle, wanted: string, url: string, opts: FolderWriteOptions = {}): Promise<{ name: string; bytes: number }> {
  const fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  let res: Response;
  try {
    res = await fetchImpl(url, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: opts.signal });
  } catch (err) {
    if (opts.signal?.aborted) throw new DownloadError('cancelled', false, err);
    if (err instanceof TypeError && (typeof navigator === 'undefined' || navigator.onLine !== false)) throw new CorsBlockedError();
    throw new DownloadError('network', true, err);
  }
  if (!res.ok || !res.body) throw new DownloadError(res.status === 401 || res.status === 403 || res.status === 404 || res.status === 410 ? 'link_expired' : 'network', false);
  const total = Number(res.headers.get('content-length')) || null;
  let writable: WritableLike;
  let name: string;
  try {
    name = await freeFileName(folder, wanted);
    writable = await (await folder.getFileHandle(name, { create: true })).createWritable();
  } catch (err) {
    void res.body.cancel().catch(() => undefined);
    throw new DownloadError('store_failed', false, err);
  }
  const reader = res.body.getReader();
  let done = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      try {
        await writable.write(chunk.value);
      } catch (err) {
        throw new DownloadError('store_failed', false, err);
      }
      done += chunk.value.length;
      opts.onProgress?.(done, total);
    }
    await writable.close();
    return { name, bytes: done };
  } catch (err) {
    void reader.cancel().catch(() => undefined);
    try {
      await (writable.abort ? writable.abort() : writable.close());
    } catch {
    }
    try {
      await folder.removeEntry?.(name);
    } catch {
    }
    if (err instanceof DownloadError) throw err;
    throw new DownloadError(opts.signal?.aborted ? 'cancelled' : 'network', !opts.signal?.aborted, err);
  }
}

export interface BrowserTab {
  go(url: string): void;
  close(): void;
}

export function openBrowserTab(open: (url: string, target: string) => Window | null = (u, t) => window.open(u, t)): BrowserTab | null {
  let win: Window | null = null;
  try {
    win = open('about:blank', '_blank');
  } catch {
    win = null;
  }
  if (!win) return null;
  try {
    win.document.title = tr('Téléchargement…');
    win.document.body.innerHTML =
      '<meta name="referrer" content="no-referrer"><p style="font:16px system-ui,sans-serif;color:#ccc;background:#111;margin:0;padding:24px">' +
      tr('Préparation du téléchargement… Cet onglet se fermera de lui-même, ou affichera la vidéo : utilise alors « Enregistrer sous ».') + '</p>';
    win.document.body.style.background = '#111';
  } catch {
  }
  try {
    win.opener = null;
  } catch {
  }
  const tab = win;
  return {
    go(url: string) {
      tab.location.replace(url);
    },
    close() {
      try {
        tab.close();
      } catch {
      }
    },
  };
}

export function browserDownload(url: string, name: string, doc: Document = document): void {
  const a = doc.createElement('a');
  a.href = url;
  a.download = name;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.referrerPolicy = 'no-referrer';
  a.style.display = 'none';
  doc.body.appendChild(a);
  a.click();
  a.remove();
}
