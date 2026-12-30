import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

interface NativeDownloadStart {
  id: string;
  url: string;
  title: string;
  bytesTotal?: number;
  etag?: string;
  maxBytes?: number;
}

export interface NativeDownloadResult {
  bytesDone: number;
  bytesTotal?: number;
  etag?: string;
  lastModified?: string;
}

export interface NativeDownloadProgress extends NativeDownloadResult {
  id: string;
}

export interface LaststreamDownloadsPlugin {
  start(options: NativeDownloadStart): Promise<NativeDownloadResult>;
  cancel(options: { id: string }): Promise<void>;
  size(options: { id: string }): Promise<{ size: number }>;
  truncate(options: { id: string; len: number }): Promise<void>;
  write(options: { id: string; offset: number; data: string }): Promise<void>;
  finalize(options: { id: string }): Promise<void>;
  remove(options: { id: string }): Promise<void>;
  usage(): Promise<{ used: number; available?: number }>;
  localPath(options: { id: string }): Promise<{ path: string; uri: string }>;
  requestNotifications(): Promise<{ granted: boolean }>;
  addListener(event: 'progress', fn: (data: NativeDownloadProgress) => void): Promise<PluginListenerHandle>;
}

export const NativeDownloads = registerPlugin<LaststreamDownloadsPlugin>('LaststreamDownloads');

export function nativeCode(err: unknown): string | undefined {
  const code = typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined;
  return typeof code === 'string' ? code : undefined;
}

export function isAndroidDownloads(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('LaststreamDownloads');
  } catch {
    return false;
  }
}
