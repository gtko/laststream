import type { PluginListenerHandle } from '@capacitor/core';
import { NativeDownloads, nativeCode, type LaststreamDownloadsPlugin, type NativeDownloadResult } from './androidPlugin';
import type { TransferFn } from './manager';
import { DownloadError, type DownloadErrorCode, type TransferProgress } from './types';

const NATIVE_CODES: readonly DownloadErrorCode[] = [
  'link_expired', 'content', 'network', 'range_mismatch', 'quota_exceeded', 'store_full', 'store_failed', 'cancelled',
];
const RETRYABLE: readonly DownloadErrorCode[] = ['link_expired', 'network'];

function transferError(err: unknown): DownloadError {
  const raw = nativeCode(err);
  const code: DownloadErrorCode = NATIVE_CODES.includes(raw as DownloadErrorCode) ? (raw as DownloadErrorCode) : 'network';
  return new DownloadError(code, RETRYABLE.includes(code), raw);
}

const cancelled = (): DownloadError => new DownloadError('cancelled', false);

async function quietly(op: () => Promise<unknown> | undefined): Promise<void> {
  try {
    await op();
  } catch {
  }
}

async function listenProgress(
  plugin: LaststreamDownloadsPlugin,
  id: string,
  onProgress: (p: TransferProgress) => void | Promise<void>,
): Promise<PluginListenerHandle | undefined> {
  try {
    return await plugin.addListener('progress', (ev) => {
      if (ev?.id !== id) return;
      const p: TransferProgress = { bytesDone: ev.bytesDone, bytesTotal: ev.bytesTotal, etag: ev.etag, lastModified: ev.lastModified };
      try {
        void Promise.resolve(onProgress(p)).catch(() => undefined);
      } catch {
      }
    });
  } catch {
    return undefined;
  }
}

export function createAndroidTransfer(plugin: LaststreamDownloadsPlugin = NativeDownloads): TransferFn {
  let askedNotifications = false;

  return async (p, item): Promise<TransferProgress> => {
    if (p.signal.aborted) throw cancelled();
    if (!askedNotifications) {
      askedNotifications = true;
      void quietly(() => plugin.requestNotifications());
    }

    const { id } = item;
    let handle: PluginListenerHandle | undefined;
    let onAbort: (() => void) | undefined;
    try {
      handle = await listenProgress(plugin, id, p.onProgress);
      if (p.signal.aborted) throw cancelled();

      onAbort = () => void quietly(() => plugin.cancel({ id }));
      p.signal.addEventListener('abort', onAbort, { once: true });

      let res: NativeDownloadResult;
      try {
        res = await plugin.start({ id, url: p.url, title: item.title, bytesTotal: p.bytesTotal, etag: p.etag, maxBytes: p.maxBytes });
      } catch (err) {
        throw p.signal.aborted ? cancelled() : transferError(err);
      }
      if (p.signal.aborted) throw cancelled();
      return { bytesDone: res.bytesDone, bytesTotal: res.bytesTotal, etag: res.etag, lastModified: res.lastModified };
    } finally {
      if (onAbort) p.signal.removeEventListener('abort', onAbort);
      await quietly(async () => handle?.remove());
    }
  };
}
