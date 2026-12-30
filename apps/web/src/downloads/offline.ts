import { androidLocalFile } from './androidStore';
import { createDownloadIndex } from './index';
import { isPurgePending } from './settings';
import { getShellDownloadPath } from './shellStore';
import { createWebDownloadStore } from './webStore';
import { downloadId, type DownloadIndex, type DownloadItem } from './types';

export type OfflinePlatform = 'web' | 'android' | 'shell';

export interface OfflineSource {
  id: string;
  platform: OfflinePlatform;
  url: string;
  filename: string;
  container: string;
  quality: string;
  size: number;
  release(): void;
}

export interface OfflineProviders {
  blob?: (id: string, type: string, size: number) => Promise<Blob | null>;
  android?: (id: string) => Promise<{ path: string; uri: string } | null>;
  shell?: (id: string) => Promise<string | null>;
}

export interface OfflineDeps {
  index: DownloadIndex;
  providers: OfflineProviders;
  createObjectURL?: (blob: Blob) => string;
  revokeObjectURL?: (url: string) => void;
}

export interface OfflineRef {
  key: string;
  season?: number | null;
  episode?: number | null;
}

const MIME: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo', ts: 'video/mp2t',
};

export function extensionOf(name: string): string {
  const m = /\.([a-z0-9]{2,5})$/i.exec(name.replace(/[?#].*$/s, ''));
  return (m?.[1] ?? '').toLowerCase();
}

const containerOf = (item: DownloadItem): string => {
  const c = (item.container ?? '').toLowerCase();
  return /^[a-z0-9]{2,5}$/.test(c) ? c : extensionOf(item.filename ?? '');
};

export async function findDownloaded(index: DownloadIndex, ref: OfflineRef): Promise<DownloadItem | null> {
  const id = downloadId(ref.key, ref.season ?? undefined, ref.episode ?? undefined);
  try {
    const all = await index.all();
    return all.find((i) => i.id === id && i.state === 'done') ?? null;
  } catch {
    return null;
  }
}

export async function findOfflineSource(deps: OfflineDeps, platform: OfflinePlatform, ref: OfflineRef): Promise<OfflineSource | null> {
  const item = await findDownloaded(deps.index, ref);
  if (!item) return null;
  const container = containerOf(item);
  const filename = item.filename ?? '';
  const base = { id: item.id, platform, filename, container, quality: item.source.quality ?? '', size: item.bytesTotal ?? item.bytesDone };
  try {
    if (platform === 'android') {
      const f = await deps.providers.android?.(item.id);
      return f ? { ...base, url: f.uri, release: () => undefined } : null;
    }
    if (platform === 'shell') {
      const path = await deps.providers.shell?.(item.id);
      return path ? { ...base, url: path, release: () => undefined } : null;
    }
    const blob = await deps.providers.blob?.(item.id, MIME[container] ?? '', base.size);
    if (!blob) return null;
    const make = deps.createObjectURL ?? ((b: Blob) => URL.createObjectURL(b));
    const revoke = deps.revokeObjectURL ?? ((u: string) => URL.revokeObjectURL(u));
    const url = make(blob);
    let released = false;
    return { ...base, url, release: () => { if (!released) { released = true; revoke(url); } } };
  } catch {
    return null;
  }
}

const IDB_MAX_BYTES = 1.5e9;

let sharedIndex: DownloadIndex | null = null;
let webStore: ReturnType<typeof createWebDownloadStore> | null = null;

function sharedDownloadIndex(): DownloadIndex {
  sharedIndex ??= createDownloadIndex();
  return sharedIndex;
}

export function offlineSourceFor(platform: OfflinePlatform, ref: OfflineRef, index: DownloadIndex = sharedDownloadIndex()): Promise<OfflineSource | null> {
  if (isPurgePending()) return Promise.resolve(null);
  return findOfflineSource(
    {
      index,
      providers: {
        blob: async (id, type, size) => {
          const store = (webStore ??= createWebDownloadStore());
          if (size > IDB_MAX_BYTES && (await store.info()).backend === 'indexeddb') return null;
          return store.file(id, type);
        },
        android: (id) => androidLocalFile(id),
        shell: (id) => getShellDownloadPath(id),
      },
    },
    platform,
    ref,
  );
}
