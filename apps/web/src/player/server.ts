import { isNativePlayer, nativeFetch } from './native';
import { isShellEnvironment } from './shellEnv';
import { t } from '../i18n';
import { httpFetch } from '../data/network';

const DEFAULT_SERVER = 'http://127.0.0.1:11470';
export const SERVER_STORAGE_KEY = 'laststream.streamingServer';

let shellAddress = '';
export function setShellServerAddress(addr: string): void {
  shellAddress = typeof addr === 'string' ? addr : '';
}

const PROXY_PATH = '/_ss';

function customBase(): string {
  let custom = '';
  try { custom = globalThis.localStorage?.getItem(SERVER_STORAGE_KEY) ?? ''; } catch {}
  return (custom || shellAddress).replace(/\/+$/, '');
}

export function corsFriendlyOrigin(origin: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1):11470$/.test(origin) || /^https:\/\/([a-z0-9-]+\.)*(strem\.io|stremio\.com)$/.test(origin);
}

export function serverCandidates(origin = globalThis.location?.origin ?? ''): string[] {
  const out: string[] = [];
  const add = (b: string): void => { if (b && !out.includes(b)) out.push(b); };
  add(customBase());
  const proxy = /^https?:/.test(origin) ? origin + PROXY_PATH : '';
  if (corsFriendlyOrigin(origin)) { add(DEFAULT_SERVER); add(proxy); } else { add(proxy); add(DEFAULT_SERVER); }
  return out;
}

let resolved = '';

export function serverBase(): string {
  return resolved || customBase() || DEFAULT_SERVER;
}

const join = (base: string, path: string): string => base.replace(/\/+$/, '') + path;

async function getJson<T>(url: string, timeoutMs = 8000, init?: RequestInit): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  if (init?.signal) {
    if (init.signal.aborted) ctl.abort(); else init.signal.addEventListener('abort', () => ctl.abort(), { once: true });
  }
  try {
    const res = isNativePlayer() ? await nativeFetch(url, init, timeoutMs) : await httpFetch(url, { ...init, signal: ctl.signal });
    if (!res.ok) throw new Error(res.status + ' ' + res.statusText);
    const json = (await res.json()) as T & { error?: unknown };
    if (json && typeof json === 'object' && 'error' in json && json.error) {
      const e = json.error as { message?: string } | string;
      throw new Error(typeof e === 'string' ? e : e.message ?? t('erreur du serveur'));
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

let aliveCache: { at: number; ok: boolean } | null = null;

function plainWebWithoutServer(): boolean {
  try {
    return !isShellEnvironment() && customBase() === '';
  } catch {
    return false;
  }
}

export function resetServerAliveCache(): void {
  aliveCache = null;
  resolved = '';
}

export function serverLikelyUp(): boolean {
  if (plainWebWithoutServer()) return false;
  return aliveCache ? aliveCache.ok : customBase() !== '';
}

export async function serverAlive(now = Date.now()): Promise<boolean> {
  if (plainWebWithoutServer()) return false;
  if (aliveCache && now - aliveCache.at < 30_000) return aliveCache.ok;
  let ok = false;
  for (const base of serverCandidates()) {
    try {
      await getJson(join(base, '/settings'), 2500);
      resolved = base;
      ok = true;
      break;
    } catch {}
  }
  aliveCache = { at: now, ok };
  return ok;
}

export interface ProbeStream {
  id?: number;
  track: 'audio' | 'video' | 'subtitle' | 'attachment' | string;
  codec?: string;
  channels?: number;
  lang?: string;
  language?: string;
  title?: string;
  label?: string;
  frameRate?: number;
  width?: number;
  height?: number;
  bitrate?: number;
  default?: boolean;
  forced?: boolean;
}

export interface Probe {
  format?: { name?: string; duration?: number };
  streams: ProbeStream[];
}

export interface MediaCaps {
  formats: string[];
  videoCodecs: string[];
  audioCodecs: string[];
  maxAudioChannels: number;
  dolbyNative?: boolean;
}

export function probeUrl(base: string, mediaURL: string): string {
  return join(base, '/hlsv2/probe?' + new URLSearchParams([['mediaURL', mediaURL]]).toString());
}

export async function fetchProbe(mediaURL: string, base = serverBase(), signal?: AbortSignal): Promise<Probe | null> {
  try {
    const p = await getJson<Probe>(probeUrl(base, mediaURL), 20_000, { signal });
    return p && Array.isArray(p.streams) ? p : null;
  } catch {
    return null;
  }
}

export function hlsQuery(mediaURL: string, caps: Pick<MediaCaps, 'videoCodecs' | 'audioCodecs' | 'maxAudioChannels'>, forceTranscoding = false, maxWidth = 0): string {
  const q = new URLSearchParams([['mediaURL', mediaURL]]);
  if (forceTranscoding) q.set('forceTranscoding', '1');
  if (maxWidth > 0) q.set('maxWidth', String(Math.round(maxWidth)));
  caps.videoCodecs.forEach((c) => q.append('videoCodecs', c));
  caps.audioCodecs.forEach((c) => q.append('audioCodecs', c));
  q.set('maxAudioChannels', String(caps.maxAudioChannels));
  return q.toString();
}

export function hlsMasterUrl(base: string, id: string, mediaURL: string, caps: Pick<MediaCaps, 'videoCodecs' | 'audioCodecs' | 'maxAudioChannels'>, forceTranscoding = false, maxWidth = 0): string {
  return join(base, '/hlsv2/' + encodeURIComponent(id) + '/master.m3u8?' + hlsQuery(mediaURL, caps, forceTranscoding, maxWidth));
}

export function newSessionId(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto?.getRandomValues?.(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('') || String(Date.now());
}

export function embeddedSubtitleUrl(base: string, id: string, streamId: number, query: string): string {
  return join(base, '/hlsv2/' + encodeURIComponent(id) + '/source/subtitle/' + streamId + '.ass?' + query);
}

export function proxyUrl(base: string, streamURL: string, requestHeaders: Record<string, string> = {}, responseHeaders: Record<string, string> = {}): string {
  const u = new URL(streamURL);
  const o = new URLSearchParams();
  o.set('d', u.origin);
  Object.entries(requestHeaders).forEach(([k, v]) => o.append('h', k + ':' + v));
  Object.entries(responseHeaders).forEach(([k, v]) => o.append('r', k + ':' + v));
  return join(base, '/proxy/' + o.toString() + u.pathname) + u.search;
}

export function subtitlesVttUrl(base: string, from: string): string {
  return join(base, '/subtitles.vtt?' + new URLSearchParams([['from', from]]).toString());
}

export interface OpenSubParams { hash: string | null; size: number | null }

export async function fetchOpenSubParams(videoUrl: string, base = serverBase()): Promise<OpenSubParams | null> {
  try {
    const r = await getJson<{ result?: { hash?: string; size?: number } }>(join(base, '/opensubHash?' + new URLSearchParams([['videoUrl', videoUrl]]).toString()), 15_000);
    return { hash: typeof r.result?.hash === 'string' ? r.result.hash : null, size: typeof r.result?.size === 'number' ? r.result.size : null };
  } catch {
    return null;
  }
}
