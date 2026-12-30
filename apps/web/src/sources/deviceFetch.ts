import { parseLanguages } from '@laststream/protocol/language';
import { is1440Text, type DeviceTarget } from '../data/sources';
import type { Resolution, Stream } from '../data/stream';
import { browserFetchHttp, capacitorHttp, capacitorNative, nativeKind, NATIVE_ADDON_COMMAND, shellHttp, type HttpFn } from './debrid/http';
import { t as tr } from '../i18n';

export const DEVICE_FETCH_TIMEOUT_MS = 15_000;
const MAX_BODY_BYTES = 4 * 1024 * 1024;

const GENERIC_ADDON_NAMES = [tr('addon amont'), 'torznab', 'source', ''];
const knownAddonNames = new Map<string, string>();

const isGenericAddonName = (name: string): boolean => GENERIC_ADDON_NAMES.includes(name.trim().toLowerCase());

export function addonKey(raw: string): string {
  try {
    const url = new URL(raw.replace(/^stremio:\/\//i, 'https://'));
    url.search = '';
    url.hash = '';
    url.pathname = url.pathname.replace(/\/(manifest\.json|stream\/[^/]+\/[^/]+\.json)$/i, '').replace(/\/+$/, '');
    return url.origin + url.pathname;
  } catch {
    return '';
  }
}

export function rememberAddonName(addonUrl: string, name: string): void {
  const key = addonKey(addonUrl);
  const clean = name.trim();
  if (key && clean && !isGenericAddonName(clean)) knownAddonNames.set(key, clean);
}

export function deviceAddonName(target: DeviceTarget): string {
  if (!isGenericAddonName(target.addonId)) return target.addonId.trim();
  const known = knownAddonNames.get(addonKey(target.url));
  if (known) return known;
  try {
    return new URL(target.url).hostname.replace(/^www\./i, '') || target.addonId;
  } catch {
    return target.addonId;
  }
}

const RES_SCORE: Record<Resolution, number> = { '2160p': 400, '1440p': 350, '1080p': 300, '720p': 200, '480p': 100, SD: 50, unknown: 0 };

function resolutionOf(t: string): Resolution {
  if (/2160p?|\b4k\b|\buhd\b/i.test(t)) return '2160p';
  if (is1440Text(t)) return '1440p';
  if (/1080p?|\bfhd\b/i.test(t)) return '1080p';
  if (/720p?/i.test(t)) return '720p';
  if (/480p?/i.test(t)) return '480p';
  return /\b(sd|dvdrip|cam|hdts)\b/i.test(t) ? 'SD' : 'unknown';
}

const SOURCES: Array<[RegExp, string]> = [
  [/remux/i, 'REMUX'], [/blu-?ray|bdrip|brrip/i, 'BluRay'], [/web-?dl/i, 'WEB-DL'], [/web-?rip/i, 'WEBRip'],
  [/hdtv/i, 'HDTV'], [/dvd/i, 'DVDRip'], [/\bcam\b|hdcam/i, 'CAM'], [/\bts\b|telesync/i, 'TS'],
];

function sizeOf(t: string, hints: Record<string, unknown>): number | undefined {
  if (typeof hints.videoSize === 'number' && hints.videoSize > 0) return hints.videoSize;
  const m = /(\d+(?:[.,]\d+)?)\s*(tb|to|gb|go|mb|mo)\b/i.exec(t);
  if (!m) return undefined;
  const n = Number((m[1] ?? '').replace(',', '.'));
  const unit = (m[2] ?? '').toLowerCase();
  const mult = unit === 'tb' || unit === 'to' ? 1e12 : unit === 'gb' || unit === 'go' ? 1e9 : 1e6;
  return Math.round(n * mult);
}

function seedersOf(t: string): number | undefined {
  const m = /(?:👤|👥|seeders?:?)\s*(\d+)/i.exec(t);
  return m ? Number(m[1]) : undefined;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

export function normalizeDeviceStream(raw: unknown, addonId: string): Stream | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const url = str(r.url);
  const httpUrl = url && /^https?:\/\//i.test(url) ? url : undefined;
  const infoHash = str(r.infoHash)?.toLowerCase();
  if (!httpUrl && !(infoHash && /^[0-9a-f]{40}$/.test(infoHash))) return null;
  const hints = typeof r.behaviorHints === 'object' && r.behaviorHints !== null && !Array.isArray(r.behaviorHints) ? (r.behaviorHints as Record<string, unknown>) : {};
  const name = str(r.name) ?? '';
  const title = str(r.title) ?? '';
  const description = str(r.description) ?? '';
  const filename = str(hints.filename);
  const text = [name, title, description, filename].filter(Boolean).join(' ');
  const resolution = resolutionOf(text);
  const source = SOURCES.find(([re]) => re.test(text))?.[1] ?? 'unknown';
  const codec = /av1/i.test(text) ? 'AV1' : /hevc|x265|h\.?265/i.test(text) ? 'HEVC' : /x264|h\.?264|avc/i.test(text) ? 'AVC' : 'unknown';
  const hdr = [/dolby.?vision|\bdv\b/i.test(text) ? 'DV' : '', /hdr10\+/i.test(text) ? 'HDR10+' : /hdr/i.test(text) ? 'HDR10' : ''].filter(Boolean);
  const { languages, frVariant } = parseLanguages(text);
  const sizeBytes = sizeOf(text, hints);
  const seeders = seedersOf(text);
  const cached = /⚡|\[[a-z]{1,3}\+\]/i.test(name);
  const score = RES_SCORE[resolution] + (cached ? 60 : 0) + Math.min(seeders ?? 0, 100) / 5 + (languages.includes('fr') || languages.includes('multi') ? 20 : 0) + (source === 'CAM' || source === 'TS' ? -300 : 0);
  const stream: Stream = {
    ...(name ? { name } : {}),
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    ...(httpUrl ? { url: httpUrl } : {}),
    ...(infoHash && !httpUrl ? { infoHash } : {}),
    ...(typeof r.fileIdx === 'number' && !httpUrl ? { fileIdx: r.fileIdx } : {}),
    behaviorHints: {
      ...(filename ? { filename } : {}),
      ...(typeof hints.videoSize === 'number' ? { videoSize: hints.videoSize } : {}),
      ...(typeof hints.bingeGroup === 'string' ? { bingeGroup: hints.bingeGroup } : {}),
      ...(hints.notWebReady === true ? { notWebReady: true } : {}),
      ...(!httpUrl ? { lastDebrid: 'client' } : {}),
    },
    laststream: {
      resolution, height: parseInt(resolution, 10) || 0, source, codec, hdr, languages, ...(frVariant ? { frVariant } : {}),
      ...(sizeBytes ? { sizeBytes } : {}), ...(seeders !== undefined ? { seeders } : {}),
      cached, score, estBitrateKbps: null,
      origins: [{ kind: 'addon', name: addonId }],
      ...(filename ? { filename } : {}),
    },
    viaDevice: true,
  };
  return stream;
}

export function normalizeDeviceResponse(body: unknown, addonId: string): Stream[] {
  const list = (body as { streams?: unknown } | null)?.streams;
  if (!Array.isArray(list)) return [];
  return list.flatMap((s) => { const n = normalizeDeviceStream(s, addonId); return n ? [n] : []; });
}

export function mergeDeviceStreams(base: readonly Stream[], extra: readonly Stream[]): Stream[] {
  const hashes = new Set<string>();
  const urls = new Set<string>();
  const note = (s: Stream): void => {
    if (typeof s.infoHash === 'string') hashes.add(s.infoHash.toLowerCase());
    if (typeof s.url === 'string') urls.add(s.url);
  };
  base.forEach(note);
  const out = [...base];
  for (const s of extra) {
    const dup = (typeof s.infoHash === 'string' && hashes.has(s.infoHash.toLowerCase())) || (typeof s.url === 'string' && urls.has(s.url));
    if (dup) continue;
    note(s);
    out.push(s);
  }
  return out;
}

export function deviceHttp(allowed: ReadonlySet<string>, deps: { fetchHttp?: HttpFn; nativeHttp?: HttpFn | null } = {}): HttpFn {
  const fetchHttp = deps.fetchHttp ?? browserFetchHttp();
  const native = deps.nativeHttp !== undefined ? deps.nativeHttp : (() => {
    const kind = nativeKind();
    return kind === 'shell' ? shellHttp(undefined, NATIVE_ADDON_COMMAND) : capacitorNative() ? capacitorHttp() : null;
  })();
  return async (req) => {
    if (!allowed.has(req.url)) throw new Error('url_not_allowed');
    try {
      return await fetchHttp(req);
    } catch (err) {
      if (!native || (err as { code?: string })?.code === 'aborted') throw err;
      return native(req);
    }
  };
}

export interface DeviceFetchHooks {
  http?: HttpFn;
  timeoutMs?: number;
  onAddon: (target: DeviceTarget, streams: Stream[]) => void;
}

export async function fetchDeviceStreams(targets: readonly DeviceTarget[], hooks: DeviceFetchHooks): Promise<void> {
  const timeoutMs = hooks.timeoutMs ?? DEVICE_FETCH_TIMEOUT_MS;
  const http = hooks.http ?? deviceHttp(new Set(targets.map((t) => t.url)));
  await Promise.all(targets.map(async (target) => {
    let streams: Stream[] = [];
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const work = http({ url: target.url, headers: { Accept: 'application/json' }, timeoutMs, signal: ctl.signal });
      const expired = new Promise<never>((_, reject) => { timer = setTimeout(() => { ctl.abort(); reject(new Error('timeout')); }, timeoutMs); });
      const res = await Promise.race([work, expired]);
      if (res.status >= 200 && res.status < 300 && res.body.byteLength <= MAX_BODY_BYTES) {
        streams = normalizeDeviceResponse(JSON.parse(new TextDecoder().decode(res.body)), deviceAddonName(target));
      }
    } catch {
      streams = [];
    } finally {
      clearTimeout(timer);
    }
    hooks.onAddon(target, streams);
  }));
}
