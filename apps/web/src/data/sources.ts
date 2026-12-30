import { addonUrl, ltUrl } from './config';
import { getBandwidthSetting, type BandwidthSetting } from './prefs';
import { getLaststream, type Lang, type LastStreamInfo, type Stream } from './stream';
import { requestJson } from './transport';
import { t, intlLocale } from '../i18n';

export type QualityGroupKey = '2160p' | '1440p' | '1080p' | '720p' | 'SD' | 'other';
export const QUALITY_GROUP_ORDER: readonly QualityGroupKey[] = ['2160p', '1440p', '1080p', '720p', 'SD', 'other'];
export const QUALITY_LABEL: Record<QualityGroupKey, string> = {
  '2160p': '4K · 2160p', '1440p': '2K · 1440p', '1080p': t('Full HD · 1080p'), '720p': t('HD · 720p'), SD: 'SD', other: t('Autres'),
};

export interface QualityGroup<T> {
  key: QualityGroupKey;
  streams: T[];
}

export function stremioId(imdbId: string, season?: number | null, episode?: number | null): string {
  return season != null && episode != null ? `${imdbId}:${season}:${episode}` : imdbId;
}

export function episodeStreamId(imdbId: string, season?: number | null, episode?: number | null, streamId?: string | null): string {
  return streamId || stremioId(imdbId, season ?? 1, episode ?? 1);
}


export interface StreamOptions {
  torrents?: boolean;
  streamId?: string | null;
  altIds?: readonly string[];
}

function streamQuery(opts: StreamOptions): string {
  const parts = [...(opts.torrents ? ['torrents=1'] : []), ...(opts.altIds?.length ? ['alt=' + opts.altIds.map(encodeURIComponent).join(',')] : [])];
  return parts.length ? '?' + parts.join('&') : '';
}

export interface StreamsResult {
  streams: Stream[];
  pending: string[];
  notice?: string;
  clientDebrid?: boolean;
  onlyCached?: boolean;
  deviceFetch?: DeviceTarget[];
  notYetDigital?: boolean;
  digitalDate?: string;
}

const isoDayOf = (v: unknown): string | undefined => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : undefined);

export function notYetDigitalOf(raw: { notYetDigital?: unknown; digitalDate?: unknown }): { notYetDigital?: true; digitalDate?: string } {
  if (raw.notYetDigital !== true) return {};
  const digitalDate = isoDayOf(raw.digitalDate);
  return digitalDate === undefined ? { notYetDigital: true } : { notYetDigital: true, digitalDate };
}

export function notYetDigitalText(digitalDate?: string): string {
  if (digitalDate === undefined) return t('Pas encore disponible en streaming.');
  const d = new Date(digitalDate + 'T00:00:00');
  const label = Number.isNaN(d.getTime()) ? digitalDate : d.toLocaleDateString(intlLocale(), { day: 'numeric', month: 'long', year: 'numeric' });
  return t('Pas encore disponible en streaming (sortie numérique prévue le {label}).', { label });
}

export interface DeviceTarget {
  addonId: string;
  url: string;
}

export function parseDeviceTargets(raw: unknown): DeviceTarget[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: DeviceTarget[] = [];
  for (const e of raw as Array<Record<string, unknown> | null>) {
    const url = typeof e?.url === 'string' ? e.url : '';
    const addonId = typeof e?.addonId === 'string' ? e.addonId.trim() : '';
    if (!addonId || !/^https?:\/\//i.test(url) || seen.has(url)) continue;
    try { new URL(url); } catch { continue; }
    seen.add(url);
    out.push({ addonId, url });
  }
  return out;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : []);

export async function fetchStreamsResult(type: 'movie' | 'tv', imdbId: string, season?: number | null, episode?: number | null, opts: StreamOptions = {}): Promise<StreamsResult> {
  const kind = type === 'tv' ? 'series' : 'movie';
  const id = type === 'tv' ? episodeStreamId(imdbId, season, episode, opts.streamId) : imdbId;
  const res = await requestJson<{ streams?: Stream[]; pending?: unknown; notice?: unknown; debrid?: unknown; onlyCached?: unknown; deviceFetch?: unknown; notYetDigital?: unknown; digitalDate?: unknown }>(addonUrl(`stream/${kind}/${id}.json${streamQuery(opts)}`));
  const notice = typeof res?.notice === 'string' && res.notice ? res.notice : undefined;
  const deviceFetch = parseDeviceTargets(res?.deviceFetch);
  return {
    ...(deviceFetch.length ? { deviceFetch } : {}),
    streams: Array.isArray(res?.streams) ? res.streams : [],
    pending: strings(res?.pending),
    ...(notice ? { notice } : {}),
    ...(res?.debrid === 'client' ? { clientDebrid: true, onlyCached: res.onlyCached === true } : {}),
    ...notYetDigitalOf(res ?? {}),
  };
}

export interface StreamsStatus {
  pending: string[];
  count: number;
}

export async function fetchStreamStatus(type: 'movie' | 'tv', imdbId: string, season?: number | null, episode?: number | null, opts: StreamOptions = {}): Promise<StreamsStatus | null> {
  const kind = type === 'tv' ? 'series' : 'movie';
  const id = type === 'tv' ? episodeStreamId(imdbId, season, episode, opts.streamId) : imdbId;
  try {
    const res = await requestJson<{ pending?: unknown; count?: unknown }>(ltUrl(`streams/status/${kind}/${id}`, { ...(opts.torrents ? { torrents: '1' } : {}), ...(opts.altIds?.length ? { alt: opts.altIds.join(',') } : {}) }));
    return { pending: strings(res?.pending), count: typeof res?.count === 'number' ? res.count : 0 };
  } catch {
    return null;
  }
}

const RE_1440 = /\b1440[pi]\b|\b2560\s*[x×]\s*1440\b/i;
const RE_1440_LOOSE = /\b(?:2k|qhd)\b/i;
const RE_OTHER_RES = /\b(?:2160|1080|720|480)[pi]\b|\b4k\b|\buhd\b/i;

export const is1440Text = (text: string): boolean => RE_1440.test(text) || (RE_1440_LOOSE.test(text) && !RE_OTHER_RES.test(text));

export function getQualityGroupKey(stream: object): QualityGroupKey {
  const info = getLaststream(stream);
  switch (info?.resolution) {
    case '2160p': return '2160p';
    case '1440p': return '1440p';
    case '1080p': return '1080p';
    case '720p': return '720p';
    case '480p':
    case 'SD': return 'SD';
    default: {
      if (info && info.height >= 1300 && info.height < 1900) return '1440p';
      const s = stream as { name?: unknown; title?: unknown; description?: unknown; behaviorHints?: { filename?: unknown } };
      const text = [s.name, s.title, s.description, s.behaviorHints?.filename].filter((x): x is string => typeof x === 'string').join(' ');
      return is1440Text(text) ? '1440p' : 'other';
    }
  }
}

export function sortStreams<T extends object>(streams: readonly T[]): T[] {
  const scored: Array<{ stream: T; score: number; index: number }> = [];
  const unscored: T[] = [];
  streams.forEach((stream, index) => {
    const info = getLaststream(stream);
    if (info) scored.push({ stream, score: info.score, index });
    else unscored.push(stream);
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return [...scored.map((s) => s.stream), ...unscored];
}

export function groupByQuality<T extends object>(streams: readonly T[]): QualityGroup<T>[] {
  const buckets = new Map<QualityGroupKey, T[]>();
  streams.forEach((stream) => {
    const key = getQualityGroupKey(stream);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(stream);
    else buckets.set(key, [stream]);
  });
  return QUALITY_GROUP_ORDER.filter((k) => buckets.has(k)).map((key) => ({ key, streams: buckets.get(key) ?? [] }));
}

export function copiesOf<T extends object>(stream: T, all: readonly T[]): number {
  const sig = (s: T): string | null => {
    const i = getLaststream(s);
    if (!i) return null;
    return [i.resolution, i.source, i.codec, [...i.languages].sort().join('+'), i.sizeBytes ? Math.round(i.sizeBytes / 1e8) : '?'].join('|');
  };
  const mine = sig(stream);
  return mine === null ? 1 : all.filter((s) => sig(s) === mine).length;
}

export function formatSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  const gb = bytes / 1e9;
  return gb >= 1 ? t('{v} Go', { v: gb.toFixed(1).replace('.', ',') }) : t('{v} Mo', { v: Math.round(bytes / 1e6) });
}

export function formatBitrate(kbps: number | null | undefined): string {
  if (!kbps || kbps <= 0) return '';
  return kbps >= 1000 ? (kbps / 1000).toFixed(1).replace('.', ',') + ' Mb/s' : Math.round(kbps) + ' kb/s';
}

const LANG_LABEL: Record<string, string> = { fr: 'FR', en: 'EN', es: 'ES', de: 'DE', it: 'IT', multi: 'MULTI', original: 'VO' };

export function languageLabel(info: LastStreamInfo): string {
  if (info.frVariant) return info.frVariant;
  return info.languages.map((l) => LANG_LABEL[l] ?? l.toUpperCase()).join(' · ');
}

export function matchesLanguage(info: LastStreamInfo, lang: Lang, alsoAccept: readonly Lang[] = []): boolean {
  if (alsoAccept.some((l) => info.languages.includes(l))) return true;
  if (info.languageFallback === true) return false;
  return info.languages.includes(lang) || info.languages.includes('multi');
}

const BANDWIDTH_MEASURE_URL = 'https://speed.cloudflare.com/__down?bytes=8000000';
const BANDWIDTH_MEASURE_BYTES = 8_000_000;
const BANDWIDTH_MEASURE_MS = 3000;
const BANDWIDTH_MIN_MEASURE_BYTES = 65_536;
const BANDWIDTH_STORED_TTL_MS = 24 * 60 * 60 * 1000;
const BANDWIDTH_STORAGE_KEY = 'laststream.bandwidth.measured';
export const BANDWIDTH_HEADROOM = 0.8;

export interface StoredBandwidth {
  kbps: number;
  expiresAt: number;
}

export type BandwidthPlan = { kind: 'manual'; kbps: number } | { kind: 'stored'; kbps: number } | { kind: 'measure' };

export function planBandwidth(setting: BandwidthSetting, stored: StoredBandwidth | null, now: number): BandwidthPlan {
  if (setting !== 'auto') return { kind: 'manual', kbps: setting * 1000 };
  if (stored && Number.isFinite(stored.kbps) && stored.kbps > 0 && stored.expiresAt > now) return { kind: 'stored', kbps: stored.kbps };
  return { kind: 'measure' };
}

export function readStoredBandwidth(): StoredBandwidth | null {
  try {
    const raw = globalThis.localStorage?.getItem(BANDWIDTH_STORAGE_KEY);
    if (!raw) return null;
    const e = JSON.parse(raw) as Partial<StoredBandwidth> | null;
    if (typeof e?.kbps === 'number' && typeof e.expiresAt === 'number') return { kbps: e.kbps, expiresAt: e.expiresAt };
  } catch {
  }
  return null;
}

function writeStoredBandwidth(entry: StoredBandwidth): void {
  try {
    globalThis.localStorage?.setItem(BANDWIDTH_STORAGE_KEY, JSON.stringify(entry));
  } catch {
  }
}

async function measureDownloadKbps(): Promise<number | null> {
  if (typeof fetch !== 'function') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BANDWIDTH_MEASURE_MS);
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let received = 0;
  const startedAt = performance.now();
  try {
    const response = await fetch(BANDWIDTH_MEASURE_URL, { cache: 'no-store', signal: controller.signal });
    if (!response.ok || !response.body) return null;
    reader = response.body.getReader();
    while (received < BANDWIDTH_MEASURE_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value?.byteLength ?? 0;
    }
  } catch {
  } finally {
    clearTimeout(timer);
    await reader?.cancel().catch(() => undefined);
    controller.abort();
  }
  const seconds = (performance.now() - startedAt) / 1000;
  const bytes = Math.min(received, BANDWIDTH_MEASURE_BYTES);
  if (bytes < BANDWIDTH_MIN_MEASURE_BYTES || seconds <= 0) return null;
  return (bytes * 8) / 1000 / seconds;
}

export async function testBandwidthKbps(): Promise<number | null> {
  const kbps = await measureDownloadKbps();
  if (kbps !== null) writeStoredBandwidth({ kbps, expiresAt: Date.now() + BANDWIDTH_STORED_TTL_MS });
  return kbps;
}

export async function measureBandwidthKbps(): Promise<number | null> {
  const plan = planBandwidth(getBandwidthSetting(), readStoredBandwidth(), Date.now());
  if (plan.kind !== 'measure') return plan.kbps;
  return testBandwidthKbps();
}

interface DeviceHwCodecs {
  avc: boolean;
  hevc: boolean;
  vp9: boolean;
  av1: boolean;
  dolbyVision: boolean;
}

export interface DeviceHardwareCaps {
  totalMemMb: number;
  isTv: boolean;
  hwCodecs: DeviceHwCodecs;
}

const LOW_MEM_MB = 3072;
const HEAVY_REMUX_KBPS = 20_000;

export function isAv1Info(info: Pick<LastStreamInfo, 'codec' | 'filename'>): boolean {
  return /\bav1\b|av01/i.test(`${info.codec} ${info.filename ?? ''}`);
}

export function isDolbyVisionOnlyInfo(info: Pick<LastStreamInfo, 'hdr' | 'filename'>): boolean {
  const fn = info.filename ?? '';
  const hasDv = info.hdr.some((h) => /^dv$/i.test(h) || /dolby.?vision|dovi/i.test(h)) || /\b(dv|dovi)\b|dolby.?vision/i.test(fn);
  if (!hasDv) return false;
  const hasHdr10 = info.hdr.some((h) => /hdr10/i.test(h)) || /\bhdr10\+?\b/i.test(fn);
  return !hasHdr10;
}

export function isHeavyRemuxInfo(info: Pick<LastStreamInfo, 'source' | 'filename' | 'estBitrateKbps'>): boolean {
  const isRemux = /remux/i.test(`${info.source} ${info.filename ?? ''}`);
  return isRemux && (info.estBitrateKbps === null || info.estBitrateKbps > HEAVY_REMUX_KBPS);
}

export function devicePenalty(info: LastStreamInfo, hw: DeviceHardwareCaps): number {
  let penalty = 0;
  if (!hw.hwCodecs.av1 && isAv1Info(info)) penalty += 1000;
  if (!hw.hwCodecs.dolbyVision && isDolbyVisionOnlyInfo(info)) penalty += 100;
  const lowMem = hw.totalMemMb > 0 && hw.totalMemMb < LOW_MEM_MB;
  if (lowMem && isHeavyRemuxInfo(info)) penalty += 40;
  if (lowMem && !info.cached) penalty += 20;
  return penalty;
}

export interface AutoplayPick<T> {
  stream: T;
  languageFallback: boolean;
  fallbackReason?: 'no-vf' | 'vf-too-heavy';
}

export interface AutoplayOptions {
  alsoAccept?: readonly Lang[];
  hwCaps?: DeviceHardwareCaps | null;
}

export function pickAutoplay<T extends object>(
  streams: readonly T[],
  bwKbps: number | null,
  preferred: Lang = 'fr',
  opts?: readonly Lang[] | AutoplayOptions,
): AutoplayPick<T> | null {
  const isArr = Array.isArray(opts);
  const optObj = !isArr && opts ? (opts as AutoplayOptions) : null;
  const alsoAccept: readonly Lang[] = isArr ? (opts as readonly Lang[]) : (optObj?.alsoAccept ?? []);
  const hwCaps = optObj?.hwCaps ?? null;
  const budget = bwKbps === null || !Number.isFinite(bwKbps) ? Infinity : Math.max(0, bwKbps) * BANDWIDTH_HEADROOM;
  const scored: Array<{ stream: T; info: LastStreamInfo }> = [];
  sortStreams(streams).forEach((stream) => {
    const info = getLaststream(stream);
    if (info) scored.push({ stream, info });
  });
  const fitting = scored.filter(({ info }) => info.estBitrateKbps === null || info.estBitrateKbps <= budget);
  if (hwCaps) fitting.sort((a, b) => devicePenalty(a.info, hwCaps) - devicePenalty(b.info, hwCaps));
  const [first] = fitting;
  if (!first) return null;
  const pref = fitting.find(({ info }) => matchesLanguage(info, preferred, alsoAccept));
  if (pref) return { stream: pref.stream, languageFallback: false };
  const anyPref = scored.some(({ info }) => matchesLanguage(info, preferred, alsoAccept));
  return { stream: first.stream, languageFallback: true, fallbackReason: anyPref ? 'vf-too-heavy' : 'no-vf' };
}
