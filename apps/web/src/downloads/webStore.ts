import { IdbBackend, openDownloadsDb } from './idbBackend';
import { OpfsBackend, opfsAvailable } from './opfsBackend';
import { SegmentedStore, type SegmentBackend } from './segmented';
import { estimateStorage, requestPersistence, type StorageManagerLike, type WebStorageInfo } from './webStorage';
import { DownloadError, type DownloadSink, type DownloadStore } from './types';

type WebBackendKind = SegmentBackend['kind'];

export interface WebDownloadInfo extends WebStorageInfo {
  backend: WebBackendKind | null;
}

export interface WebDownloadStoreOptions {
  prefer?: WebBackendKind;
  storage?: StorageManagerLike;
  userGesture?: () => boolean;
  detect?: () => Promise<SegmentBackend | null>;
}

async function detectBackend(prefer: WebBackendKind | undefined): Promise<SegmentBackend | null> {
  if (prefer !== 'indexeddb') {
    const dir = await opfsAvailable();
    if (dir) return new OpfsBackend(dir);
    if (prefer === 'opfs') return null;
  }
  const db = await openDownloadsDb();
  return db ? new IdbBackend(db) : null;
}

export class WebDownloadStore implements DownloadStore {
  private inner: Promise<SegmentedStore | null> | null = null;
  private persistAsked = false;

  constructor(private readonly opts: WebDownloadStoreOptions = {}) {}

  private ready(): Promise<SegmentedStore | null> {
    this.inner ??= (this.opts.detect ?? (() => detectBackend(this.opts.prefer)))().then(
      (backend) => (backend ? new SegmentedStore(backend) : null),
      () => null,
    );
    return this.inner;
  }

  private userGesture(): boolean {
    if (this.opts.userGesture) return this.opts.userGesture();
    return typeof navigator === 'undefined' || navigator.userActivation?.isActive !== false;
  }

  private async need(): Promise<SegmentedStore> {
    const store = await this.ready();
    if (!store) throw new DownloadError('store_failed', false);
    return store;
  }

  async open(id: string): Promise<DownloadSink> {
    const store = await this.need();
    if (!this.persistAsked && this.userGesture()) {
      this.persistAsked = true;
      void requestPersistence(this.opts.storage);
    }
    return store.open(id);
  }

  async size(id: string): Promise<number> {
    return (await this.ready())?.size(id) ?? 0;
  }

  async remove(id: string): Promise<void> {
    await (await this.ready())?.remove(id);
  }

  async usage(): Promise<{ used: number; available?: number }> {
    const store = await this.ready();
    const used = store ? (await store.usage()).used : 0;
    const { available } = await estimateStorage(this.opts.storage);
    return available === null ? { used } : { used, available };
  }

  async file(id: string, type?: string): Promise<Blob | null> {
    return (await this.ready())?.file(id, type) ?? null;
  }

  async info(): Promise<WebDownloadInfo> {
    const store = await this.ready();
    return { backend: store?.kind ?? null, ...(await estimateStorage(this.opts.storage)) };
  }

  persist(): Promise<boolean> {
    return requestPersistence(this.opts.storage);
  }
}

export const createWebDownloadStore = (opts?: WebDownloadStoreOptions): WebDownloadStore => new WebDownloadStore(opts);
