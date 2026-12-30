import { NativeDownloads, nativeCode, type LaststreamDownloadsPlugin } from './androidPlugin';
import { DownloadError, type DownloadSink, type DownloadStore } from './types';

function storeError(err: unknown): DownloadError {
  const code = nativeCode(err);
  return new DownloadError(code === 'store_full' ? 'store_full' : 'store_failed', false, code);
}

function toBase64(bytes: Uint8Array): string {
  const step = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export function createAndroidStore(plugin: LaststreamDownloadsPlugin = NativeDownloads): DownloadStore {
  const call = async <T>(op: () => Promise<T>): Promise<T> => {
    try {
      return await op();
    } catch (err) {
      throw storeError(err);
    }
  };

  const sizeOf = async (id: string): Promise<number> => {
    try {
      return (await plugin.size({ id })).size;
    } catch (err) {
      if (nativeCode(err) === 'not_found') return 0;
      throw storeError(err);
    }
  };

  const sinkFor = (id: string): DownloadSink => ({
    size: () => sizeOf(id),
    write: (offset, chunk) => call(() => plugin.write({ id, offset, data: toBase64(chunk) })),
    truncate: (len) => call(() => plugin.truncate({ id, len })),
    finalize: () => call(() => plugin.finalize({ id })),
    close: async () => undefined,
  });

  return {
    async open(id) {
      return sinkFor(id);
    },
    size: (id) => sizeOf(id),
    async remove(id) {
      try {
        await plugin.remove({ id });
      } catch (err) {
        if (nativeCode(err) !== 'not_found') throw storeError(err);
      }
    },
    async usage() {
      const r = await call(() => plugin.usage());
      return { used: r.used, available: r.available };
    },
  };
}

export async function androidLocalFile(id: string, plugin: LaststreamDownloadsPlugin = NativeDownloads): Promise<{ path: string; uri: string } | null> {
  try {
    const { path, uri } = await plugin.localPath({ id });
    return { path, uri };
  } catch (err) {
    if (nativeCode(err) === 'not_found') return null;
    throw storeError(err);
  }
}
