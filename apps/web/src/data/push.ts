import { Capacitor, registerPlugin } from '@capacitor/core';
import { getLocale } from '../i18n';
import { call } from './userApi';

export type PushTopic = 'recap';
type PushChannel = 'web' | 'android' | null;

interface ServerPush {
  web: { publicKey: string } | null;
  fcm: { projectId: string; appId: string; apiKey: string; senderId: string } | null;
}

interface NativePush {
  register(config: NonNullable<ServerPush['fcm']>): Promise<{ token: string; granted: boolean }>;
  token(): Promise<{ token: string | null; granted: boolean }>;
}
const NativePush = registerPlugin<NativePush>('LaststreamPush');

const FLAG = 'ls.push.on.';
const REFRESHED = 'ls.push.refreshed.';
const REFRESH_MS = 24 * 3600 * 1000;

const ls = (): Storage | undefined => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};
const read = (k: string): string | null => {
  try { return ls()?.getItem(k) ?? null; } catch { return null; }
};
const write = (k: string, v: string | null): void => {
  try {
    if (v === null) ls()?.removeItem(k);
    else ls()?.setItem(k, v);
  } catch {}
};

function pushChannel(): PushChannel {
  try {
    if (Capacitor.isNativePlatform()) return Capacitor.isPluginAvailable('LaststreamPush') ? 'android' : null;
  } catch {}
  if ('__TAURI_INTERNALS__' in globalThis) return null;
  const w = globalThis as unknown as { chrome?: { webview?: unknown } };
  if (w.chrome?.webview) return null;
  return 'serviceWorker' in navigator && 'PushManager' in globalThis && typeof globalThis.Notification === 'function' ? 'web' : null;
}

export const pushBlocked = (): boolean => pushChannel() === 'web' && globalThis.Notification.permission === 'denied';

export const pushOnHere = (profileId: string): boolean => read(FLAG + profileId) === '1';

const base = (profileId: string) => `/profiles/${encodeURIComponent(profileId)}/push`;

async function registration(): Promise<ServiceWorkerRegistration | undefined> {
  const reg = (await navigator.serviceWorker.getRegistration('/')) ?? (await navigator.serviceWorker.register('/ls-sw.js', { scope: '/' }));
  return reg ? navigator.serviceWorker.ready : undefined;
}

function toKey(b64url: string): Uint8Array<ArrayBuffer> {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function currentDevice(): Promise<{ kind: 'web'; sub: PushSubscription } | { kind: 'fcm'; token: string } | null> {
  const channel = pushChannel();
  if (channel === 'android') {
    const { token } = await NativePush.token().catch(() => ({ token: null }));
    return token ? { kind: 'fcm', token } : null;
  }
  if (channel === 'web') {
    const reg = await registration();
    const sub = await reg?.pushManager.getSubscription();
    return sub ? { kind: 'web', sub } : null;
  }
  return null;
}

async function save(profileId: string, device: { kind: 'web'; sub: PushSubscription } | { kind: 'fcm'; token: string }, topics: PushTopic[]): Promise<void> {
  const lang = getLocale();
  const body =
    device.kind === 'web'
      ? { kind: 'web', endpoint: device.sub.endpoint, keys: device.sub.toJSON().keys, topics, lang }
      : { kind: 'fcm', endpoint: device.token, topics, lang };
  await call(base(profileId), { method: 'PUT', body, profileId });
  write(FLAG + profileId, topics.length > 0 ? '1' : null);
  write(REFRESHED + profileId, String(Date.now()));
}

let available: Promise<boolean> | undefined;
export function pushAvailable(profileId: string): Promise<boolean> {
  const channel = pushChannel();
  if (channel === null) return Promise.resolve(false);
  available ??= call<ServerPush>(base(profileId), { profileId }).then(
    (s) => (channel === 'android' ? s.fcm !== null : s.web !== null),
    () => {
      available = undefined;
      return false;
    },
  );
  return available;
}

export type PushFailure = 'unsupported' | 'unavailable' | 'denied' | 'error';

export async function enablePush(profileId: string, topics: PushTopic[] = ['recap']): Promise<true | PushFailure> {
  const channel = pushChannel();
  if (channel === null) return 'unsupported';
  let server: ServerPush;
  try {
    server = await call<ServerPush>(base(profileId), { profileId });
  } catch {
    return 'error';
  }
  try {
    return channel === 'android' ? await enableAndroid(profileId, server, topics) : await enableWeb(profileId, server, topics);
  } catch (err) {
    return failureOf(err);
  }
}

async function enableAndroid(profileId: string, server: ServerPush, topics: PushTopic[]): Promise<true | PushFailure> {
  if (!server.fcm) return 'unavailable';
  const { token, granted } = await NativePush.register(server.fcm);
  if (!granted) return 'denied';
  await save(profileId, { kind: 'fcm', token }, topics);
  return true;
}

async function enableWeb(profileId: string, server: ServerPush, topics: PushTopic[]): Promise<true | PushFailure> {
  if (!server.web) return 'unavailable';
  const permission = await globalThis.Notification.requestPermission();
  if (permission !== 'granted') return 'denied';
  const reg = await registration();
  if (!reg) return 'unsupported';
  let sub = await reg.pushManager.getSubscription();
  const key = sub?.options.applicationServerKey;
  if (sub && key && toB64url(new Uint8Array(key)) !== server.web.publicKey) {
    await sub.unsubscribe().catch(() => false);
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(server.web.publicKey) });
  await save(profileId, { kind: 'web', sub }, topics);
  return true;
}

const toB64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function failureOf(err: unknown): PushFailure {
  if ((err as { code?: string } | null)?.code === 'unavailable') return 'unsupported';
  if ((err as { name?: string } | null)?.name === 'NotAllowedError') return 'denied';
  return 'error';
}

export async function disablePush(profileId: string): Promise<void> {
  const device = await currentDevice().catch(() => null);
  if (device) {
    const endpoint = device.kind === 'web' ? device.sub.endpoint : device.token;
    await call(base(profileId) + '/remove', { method: 'POST', body: { endpoint }, profileId });
  }
  write(FLAG + profileId, null);
}

export async function sendTestPush(profileId: string): Promise<'ok' | 'gone' | 'error'> {
  const device = await currentDevice().catch(() => null);
  if (!device) return 'gone';
  const endpoint = device.kind === 'web' ? device.sub.endpoint : device.token;
  try {
    const { result } = await call<{ result: 'ok' | 'gone' | 'error' }>(base(profileId) + '/test', { method: 'POST', body: { endpoint }, profileId });
    if (result === 'gone') write(FLAG + profileId, null);
    return result;
  } catch {
    return 'error';
  }
}

export async function pushStateHere(profileId: string): Promise<boolean> {
  try {
    const device = await currentDevice();
    if (!device) {
      write(FLAG + profileId, null);
      return false;
    }
    const endpoint = device.kind === 'web' ? device.sub.endpoint : device.token;
    const { topics } = await call<{ topics: PushTopic[] | null }>(base(profileId) + '/lookup', { method: 'POST', body: { endpoint }, profileId });
    write(FLAG + profileId, topics ? '1' : null);
    return topics !== null;
  } catch {
    return pushOnHere(profileId);
  }
}

export async function refreshPush(profileId: string): Promise<void> {
  if (!pushOnHere(profileId)) return;
  if (Date.now() - Number(read(REFRESHED + profileId) || 0) < REFRESH_MS) return;
  try {
    const device = await currentDevice();
    if (!device) {
      write(FLAG + profileId, null);
      return;
    }
    await save(profileId, device, ['recap']);
  } catch {}
}
