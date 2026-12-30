import { NativeDownloads, type LaststreamDownloadsPlugin } from './androidPlugin';
import { createAndroidStore } from './androidStore';
import { createAndroidTransfer } from './androidTransfer';
import type { TransferFn } from './manager';
import type { DownloadStore } from './types';

export function createAndroidDownloads(plugin: LaststreamDownloadsPlugin = NativeDownloads): { store: DownloadStore; transfer: TransferFn } {
  return { store: createAndroidStore(plugin), transfer: createAndroidTransfer(plugin) };
}
