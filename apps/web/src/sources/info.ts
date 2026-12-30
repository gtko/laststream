import { copiesOf, formatBitrate, formatSize, getQualityGroupKey, languageLabel, type QualityGroupKey } from '../data/sources';
import type { MediaCaps } from '../player/server';
import type { SourceStatus } from '../player/native';
import { appAudioOf, conversionOf, unreadableContainer, webPlayback, type AppAudio, type WebPlayback } from './direct';
import { parseDebridUrl } from './debrid/hosts';
import { getLaststream, type Lang, type LastStreamInfo, type Resolution, type Stream } from '../data/stream';
import { t as tr } from '../i18n';

export interface Origin {
  kind: 'addon';
  name: string;
  logo?: string;
}

interface LangBadge {
  label: string;
  verified: boolean;
}

export interface SourceView {
  index: number;
  stream: Stream;
  info: LastStreamInfo | null;
  group: QualityGroupKey;
  resolution: Resolution;
  quality: string;
  sourceType: string;
  codec: string;
  hdr: string[];
  audio: string;
  langs: LangBadge[];
  hasFrench: boolean;
  sizeBytes: number;
  sizeLabel: string;
  bitrateKbps: number | null;
  bitrateLabel: string;
  durationSec: number | null;
  durationLabel: string;
  seeders: number | null;
  peers: number | null;
  copies: number;
  origins: Origin[];
  trackers: string[];
  filename: string;
  releaseGroup: string;
  status: SourceStatus;
  statusLabel: string;
  provider: string;
  playable: boolean;
  client: boolean;
  viaDevice: boolean;
  debridBy: string[];
  notWebReady: boolean;
  score: number;
  web: WebPlayback;
  convert: 'audio' | 'video' | null;
  appAudio: AppAudio;
  badContainer: string;
}

const QUALITY_BADGE: Record<Resolution, string> = {
  '2160p': '4K', '1440p': '2K', '1080p': '1080p', '720p': '720p', '480p': '480p', SD: 'SD', unknown: '?',
};

const SOURCE_TYPES: Array<[RegExp, string]> = [
  [/remux/i, 'REMUX'],
  [/blu-?ray|bdrip|brrip/i, 'BluRay'],
  [/web-?dl/i, 'WEB-DL'],
  [/web-?rip/i, 'WEBRip'],
  [/hdtv|pdtv/i, 'HDTV'],
  [/dvd/i, 'DVD'],
  [/\bweb\b/i, 'WEB'],
  [/cam|telesync|\bts\b/i, 'CAM'],
];

function sourceTypeLabel(raw: string): string {
  const t = raw.trim();
  if (!t || /^unknown$/i.test(t)) return '';
  for (const [re, label] of SOURCE_TYPES) if (re.test(t)) return label;
  return t;
}

export function hdrChips(raw: readonly string[]): string[] {
  const out = new Set<string>();
  for (const h of raw) {
    const t = h.toLowerCase();
    if (/dolby|^dv$|\bdv\b|dovi/.test(t)) out.add('DV');
    if (/hdr10\+|hdr10plus/.test(t)) out.add('HDR10+');
    else if (/hdr10/.test(t)) out.add('HDR10');
    else if (/hlg/.test(t)) out.add('HLG');
    else if (/hdr/.test(t)) out.add('HDR');
  }
  if (out.has('HDR10+') || out.has('HDR10')) out.delete('HDR');
  const order = ['DV', 'HDR10+', 'HDR10', 'HDR', 'HLG'];
  return order.filter((c) => out.has(c));
}

const AUDIO_PATTERNS: Array<[RegExp, string]> = [
  [/truehd/i, 'TrueHD'],
  [/dts-?hd[ .-]?ma|dts-?hd/i, tr('DTS-HD MA')],
  [/dts-?x/i, 'DTS:X'],
  [/\bdts\b/i, 'DTS'],
  [/ddp|dd\+|e-?ac-?3|eac3/i, 'DDP'],
  [/\bdd\b|\bac-?3\b/i, 'DD'],
  [/flac/i, 'FLAC'],
  [/opus/i, 'Opus'],
  [/aac/i, 'AAC'],
  [/mp3/i, 'MP3'],
];

export function audioLabel(audio: readonly string[] | undefined, channels: string | undefined, fallbackText = ''): string {
  const parts: string[] = [];
  const joined = (audio ?? []).join(' ');
  const text = joined || fallbackText;
  const codec = AUDIO_PATTERNS.find(([re]) => re.test(text));
  if (joined) {
    const known = codec ? codec[1] : joined.trim();
    parts.push(known);
  } else if (codec) {
    parts.push(codec[1]);
  }
  if (/atmos/i.test(text)) parts.push('Atmos');
  const ch = channels || (/\b([2578])[ .]([01])\b/.exec(text)?.slice(1, 3).join('.') ?? '');
  if (ch) parts.push(ch);
  return parts.join(' ').trim();
}

function languageBadges(info: LastStreamInfo, text: string): LangBadge[] {
  const verified = (l: Lang): boolean => info.verifiedLanguages === true || (Array.isArray(info.verifiedLanguages) && info.verifiedLanguages.includes(l));
  const out: LangBadge[] = [];
  if (info.frVariant) {
    out.push({ label: info.frVariant.toUpperCase(), verified: verified('fr') });
  }
  if (info.languages.includes('multi') && !out.some((b) => /multi/i.test(b.label))) out.push({ label: 'MULTI', verified: verified('multi') });
  if (!out.length) {
    const label = languageLabel(info);
    label.split(' · ').filter(Boolean).forEach((l) => out.push({ label: l, verified: info.languages.some((x) => x.toUpperCase() === l.toUpperCase() && verified(x)) }));
  }
  if (/vostfr/i.test(text) && !out.some((b) => /vostfr/i.test(b.label))) out.push({ label: 'VOSTFR', verified: false });
  return out;
}

const PROVIDERS = /(all-?debrid|real-?debrid|premiumize|torbox|debrid-?link|offcloud)/i;

function providerOf(info: LastStreamInfo | null, text: string): string {
  if (info?.provider) return info.provider;
  const m = PROVIDERS.exec(text);
  if (!m) return '';
  const found = m[1] ?? '';
  const k = found.toLowerCase().replace('-', '');
  const names: Record<string, string> = { alldebrid: 'AllDebrid', realdebrid: tr('Real-Debrid'), premiumize: 'Premiumize', torbox: 'TorBox', debridlink: tr('Debrid-Link'), offcloud: tr('Offcloud') };
  return names[k] ?? found;
}

export function trackerHosts(sources: unknown): string[] {
  if (!Array.isArray(sources)) return [];
  const hosts = new Set<string>();
  for (const s of sources) {
    if (typeof s !== 'string' || !s.startsWith('tracker:')) continue;
    try {
      hosts.add(new URL(s.slice(8)).hostname);
    } catch {
    }
  }
  return [...hosts];
}

export function originsOf(info: LastStreamInfo | null, stream: Stream): Origin[] {
  let list: Origin[] = [];
  if (info?.origins?.length) list = info.origins.map((o) => ({ ...o }));
  else if (typeof stream.name === 'string') {
    const first = (stream.name.split('\n')[0] ?? '').trim();
    if (first) list = [{ kind: 'addon', name: first }];
  }
  const seen = new Set<string>();
  return list.filter((o) => { const k = o.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

export function sourceKeyOf(v: SourceView): string {
  const hash = (v.stream.infoHash ?? '').toLowerCase();
  if (hash) return 'h:' + hash + ':' + (v.stream.fileIdx ?? '');
  if (isDebridUrl(v.stream.url) && v.filename && v.sizeBytes > 0) return 'r:' + v.filename.toLowerCase() + '|' + v.sizeBytes;
  const addon = (v.origins[0]?.name ?? '').toLowerCase();
  let link = '';
  try {
    const u = new URL(typeof v.stream.url === 'string' ? v.stream.url : '');
    link = u.origin + u.pathname;
  } catch {
  }
  return (link ? 'u:' + link : 'x:') + '|' + v.filename + '|' + addon;
}

export function originSummary(origins: readonly Origin[], max = 2): string {
  if (!origins.length) return '';
  const shown = origins.slice(0, max).map((o) => o.name).join(', ');
  return origins.length > max ? shown + ' +' + (origins.length - max) : shown;
}

export function formatDuration(sec: number | null): string {
  if (!sec || sec <= 0 || !Number.isFinite(sec)) return '';
  const min = Math.round(sec / 60);
  if (min < 60) return tr('{min} min', { min });
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h + ' h ' + String(m).padStart(2, '0');
}

function statusLabelOf(status: SourceStatus): string {
  switch (status) {
    case 'cached': return tr('Débridé · En cache ⚡');
    case 'uncached': return tr('Débridé · À la demande');
    default: return tr('Lien direct');
  }
}

const hasHttpUrl = (s: Stream): boolean => typeof s.url === 'string' && /^https?:\/\//i.test(s.url);

export const isDebridUrl = (url: unknown): boolean => typeof url === 'string' && /\/play\/(c\/[^/?#]+|[0-9a-f]{40})/i.test(url);

export const isClientStream = (s: Stream): boolean => s.behaviorHints?.lastDebrid === 'client' && typeof s.infoHash === 'string' && !hasHttpUrl(s);

export function isDebridLink(stream: Stream, info: LastStreamInfo | null): boolean {
  const url = typeof stream.url === 'string' ? stream.url : '';
  return (url !== '' && (parseDebridUrl(url) !== null || isDebridUrl(url))) || isClientStream(stream) || !!info?.provider;
}

export function playableStreams<T extends Stream>(streams: readonly T[], clientOk = false): T[] {
  return streams.filter((s) => hasHttpUrl(s) || (clientOk && isClientStream(s)));
}

export function clientCopiesOf(s: Stream): { copies: Array<{ infoHash: string; fileIdx?: number; filename?: string; size?: number }>; season?: number; episode?: number } {
  const raw = (s.laststream as { client?: { copies?: unknown; season?: unknown; episode?: unknown } } | undefined)?.client;
  const copies: Array<{ infoHash: string; fileIdx?: number; filename?: string; size?: number }> = [];
  if (Array.isArray(raw?.copies)) {
    for (const c of raw.copies as Array<Record<string, unknown>>) {
      if (typeof c?.infoHash !== 'string') continue;
      copies.push({
        infoHash: c.infoHash,
        ...(typeof c.fileIdx === 'number' ? { fileIdx: c.fileIdx } : {}),
        ...(typeof c.filename === 'string' ? { filename: c.filename } : {}),
        ...(typeof c.size === 'number' ? { size: c.size } : {}),
      });
    }
  }
  if (!copies.length && typeof s.infoHash === 'string') {
    copies.push({
      infoHash: s.infoHash,
      ...(typeof s.fileIdx === 'number' ? { fileIdx: s.fileIdx } : {}),
      ...(typeof s.behaviorHints?.filename === 'string' ? { filename: s.behaviorHints.filename } : {}),
      ...(typeof s.behaviorHints?.videoSize === 'number' ? { size: s.behaviorHints.videoSize } : {}),
    });
  }
  return {
    copies,
    ...(typeof raw?.season === 'number' ? { season: raw.season } : {}),
    ...(typeof raw?.episode === 'number' ? { episode: raw.episode } : {}),
  };
}

const PROVIDER_NAMES: Record<string, string> = { alldebrid: 'AllDebrid', torbox: 'TorBox', realdebrid: tr('Real-Debrid') };

export function applyVerdicts(views: readonly SourceView[], verdicts: ReadonlyMap<string, { cached: boolean | undefined; by: readonly string[] }>): SourceView[] {
  return views.map((v) => {
    if (!v.client) return v;
    const hash = (v.stream.infoHash ?? '').toLowerCase();
    const verdict = verdicts.get(hash);
    const cached = verdict?.cached === true;
    const by = cached ? [...verdict.by] : [];
    const status: SourceStatus = cached ? 'cached' : 'uncached';
    return {
      ...v,
      status,
      debridBy: by,
      statusLabel: statusLabelOf(status) + (by.length ? ' · ' + by.map((id) => PROVIDER_NAMES[id] ?? id).join(' + ') : ''),
      info: v.info ? { ...v.info, cached } : v.info,
      provider: by.length ? by.map((id) => PROVIDER_NAMES[id] ?? id).join(' + ') : v.provider,
    };
  });
}

export function toSourceView(stream: Stream, index: number, all: readonly Stream[] = [stream]): SourceView {
  const info = getLaststream(stream);
  const hints = stream.behaviorHints ?? {};
  const text = [stream.name, stream.title, stream.description, hints.filename].filter((x): x is string => typeof x === 'string').join(' ');
  const group = getQualityGroupKey(stream);
  const resolution: Resolution = group === '1440p' ? '1440p' : info?.resolution ?? (/2160|4k|uhd/i.test(text) ? '2160p' : /1080/.test(text) ? '1080p' : /720/.test(text) ? '720p' : 'unknown');
  const client = isClientStream(stream);
  const debrid = isDebridLink(stream, info);
  const provider = debrid ? providerOf(info, text) || (client ? tr('Débrideur') : isDebridUrl(stream.url) ? 'AllDebrid' : tr('Débrideur')) : '';
  const cached = debrid && info?.cached === true;
  const status: SourceStatus = !debrid ? 'direct' : cached ? 'cached' : 'uncached';
  const sizeBytes = info?.sizeBytes ?? (typeof hints.videoSize === 'number' ? hints.videoSize : 0);
  const kbps = info?.estBitrateKbps ?? (info?.bitrateMbps ? info.bitrateMbps * 1000 : null);
  const durationSec = sizeBytes > 0 && kbps && kbps > 0 ? (sizeBytes * 8) / 1000 / kbps : null;
  const filename = info?.filename ?? hints.filename ?? '';
  const trackers = trackerHosts(stream.sources);
  const origins = originsOf(info, stream);
  const langs = info ? languageBadges(info, text) : [];
  const hasFrench = info ? info.languages.includes('fr') || info.languages.includes('multi') || langs.some((b) => /^(VF|VFF|VFQ|VFI|MULTI|TRUEFRENCH)/i.test(b.label)) : /\b(vf|multi|truefrench)\b/i.test(text);
  return {
    index,
    stream,
    info,
    group,
    resolution,
    quality: QUALITY_BADGE[resolution],
    sourceType: sourceTypeLabel(info?.source ?? ''),
    codec: info && info.codec !== 'unknown' ? info.codec : '',
    hdr: hdrChips(info?.hdr ?? []),
    audio: audioLabel(info?.audio, info?.channels, text),
    langs,
    hasFrench,
    sizeBytes,
    sizeLabel: formatSize(sizeBytes),
    bitrateKbps: kbps,
    bitrateLabel: formatBitrate(kbps),
    durationSec,
    durationLabel: formatDuration(durationSec),
    seeders: info?.seeders ?? null,
    peers: info?.peers ?? null,
    copies: info?.copies ?? copiesOf(stream, all),
    origins,
    trackers,
    filename,
    releaseGroup: info?.releaseGroup ?? '',
    status,
    statusLabel: statusLabelOf(status),
    provider,
    playable: hasHttpUrl(stream) || client,
    client,
    viaDevice: stream.viaDevice === true,
    debridBy: [],
    notWebReady: hints.notWebReady === true,
    score: info?.score ?? 0,
    web: 'unknown',
    convert: null,
    appAudio: null,
    badContainer: '',
  };
}

export function toSourceViews(streams: readonly Stream[]): SourceView[] {
  return streams.map((s, i) => toSourceView(s, i, streams));
}

export function copySignature(v: SourceView): string {
  const i = v.info;
  if (!i) return 'x:' + v.index;
  return [i.resolution, i.source, i.codec, [...i.languages].sort().join('+')].join('|');
}

export function withWebPlayback(views: readonly SourceView[], caps: MediaCaps | null, opts: { appAudio?: boolean } = {}): SourceView[] {
  return views.map((v) => {
    if (!caps) return { ...v, web: 'unknown' as const, convert: null, appAudio: null, badContainer: '' };
    const c = conversionOf(v.stream, v.info, caps);
    const appAudio: AppAudio = opts.appAudio ? appAudioOf(v.stream, v.info, caps) : null;
    return { ...v, web: webPlayback(v.stream, v.info, caps), convert: c === 'audio' || c === 'video' ? c : null, appAudio, badContainer: unreadableContainer(v.stream, v.info, caps) };
  });
}
