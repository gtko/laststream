import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { recordInfoCapabilities, recordPlayerCapabilities, type ShellTransport } from './shell';

export interface AndroidDevice {
  volume: number;
  brightness: number;
  fullscreen: boolean;
}

interface LaststreamMpvPlugin {
  isAvailable(): Promise<{ available: boolean }>;
  connect(): Promise<{ info: Record<string, string> }>;
  send(options: { message: string }): Promise<void>;
  getDevice(): Promise<AndroidDevice>;
  setDevice(options: { volume?: number; brightness?: number }): Promise<Partial<AndroidDevice>>;
  addListener(event: 'signal', fn: (d: { event: string; payload: unknown }) => void): Promise<PluginListenerHandle>;
}

const LaststreamMpv = registerPlugin<LaststreamMpvPlugin>('LaststreamMpv');

function hasAndroidMpv(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('LaststreamMpv');
  } catch {
    return false;
  }
}

export function decodePayload(payload: unknown): unknown {
  if (typeof payload !== 'string') return payload;
  const s = payload.trim();
  if (!s.startsWith('{') && !s.startsWith('[')) return payload;
  try { return JSON.parse(s); } catch { return payload; }
}

export async function createAndroidTransport(plugin: LaststreamMpvPlugin = LaststreamMpv): Promise<ShellTransport | null> {
  const listeners = new Map<string, Array<(a: unknown) => void>>();
  const emit = (event: string, payload: unknown): void => {
    (listeners.get(event) ?? []).forEach((fn) => { try { fn(payload); } catch {} });
  };
  listeners.set('player-capabilities', [recordPlayerCapabilities]);
  await plugin.addListener('signal', (d) => { if (d && typeof d.event === 'string') emit(d.event, decodePayload(d.payload)); });
  const { info } = await plugin.connect();
  recordInfoCapabilities(info);
  if (info?.directVideo === 'true') plugin.send({ message: JSON.stringify(['mpv-set-direct', true]) }).catch(() => undefined);
  return {
    kind: 'android',
    info: info ?? {},
    send: (event, args) => { plugin.send({ message: JSON.stringify(args === undefined ? [event] : [event, args]) }).catch(() => undefined); },
    on: (event, fn) => { listeners.set(event, [...(listeners.get(event) ?? []), fn]); },
  };
}

let connecting: Promise<ShellTransport | null> | null = null;

export function connectAndroidMpv(): Promise<ShellTransport | null> {
  if (!hasAndroidMpv()) return Promise.resolve(null);
  if (!connecting) {
    connecting = createAndroidTransport().catch(() => null);
    void connecting.then((t) => { if (!t) connecting = null; });
  }
  return connecting;
}

export function androidDevice(): Promise<AndroidDevice | null> {
  if (!hasAndroidMpv()) return Promise.resolve(null);
  return LaststreamMpv.getDevice().catch(() => null);
}

export function setAndroidDevice(v: { volume?: number; brightness?: number }): Promise<Partial<AndroidDevice> | null> {
  if (!hasAndroidMpv()) return Promise.resolve(null);
  return LaststreamMpv.setDevice(v).catch(() => null);
}

const ISO3: Record<string, string[]> = {
  fr: ['fr', 'fra', 'fre'], en: ['en', 'eng'], es: ['es', 'spa'], de: ['de', 'deu', 'ger'],
  it: ['it', 'ita'], pt: ['pt', 'por'], nl: ['nl', 'nld', 'dut'], pl: ['pl', 'pol'],
  ja: ['ja', 'jpn'], ko: ['ko', 'kor'], ru: ['ru', 'rus'], zh: ['zh', 'zho', 'chi'],
};

export function mpvLangPref(codes: readonly string[]): string {
  const out: string[] = [];
  for (const raw of codes) {
    const c = raw.trim().toLowerCase().slice(0, 2);
    if (!c || c === 'or' || c === 'mu') continue;
    for (const tag of ISO3[c] ?? [c]) if (!out.includes(tag)) out.push(tag);
  }
  return out.join(',');
}
