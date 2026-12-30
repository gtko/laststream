import { encodeCopiesToken, type PlayCopy } from '../play/token.js';
import type { ParsedRelease, StremioStream } from '../types.js';
import { bitrateMbps } from './filter.js';
import type { StreamOrigin } from '../types.js';
import { renderTemplate, type StreamView, type TemplateId } from './templates.js';
import { fileIdxOf, infoHashOf, isDirect, type Ranked, seedersOf, sizeOf } from './types.js';

export interface PlayableCopy {
  infoHash?: string;
  fileIdx?: number;
  url?: string;
  filename?: string;
  size?: number;
  hoster?: string;
  guid?: string;
  privateTorrent?: boolean;
  cached?: boolean;
}

export interface FormatItem extends Ranked {
  copies?: PlayableCopy[];
  indexers?: string[];
  origins?: StreamOrigin[];
}

export interface FormatOptions {
  playBaseUrl: string;
  configToken: string;
  secret: string;
  template?: TemplateId;
  runtimeSeconds?: number;
  certificationFr?: number;
  releaseDate?: string;
  maxResults: number;
  hasDebrid: boolean;
  clientDebrid?: boolean;
  season?: number;
  episode?: number;
}

type Target =
  | { kind: 'direct'; url: string }
  | { kind: 'play'; url: string; direct: boolean }
  | { kind: 'client'; copies: PlayCopy[] };

const MAX_CLIENT_COPIES = 5;
const UPSTREAM_HINT_KEYS = ['proxyHeaders', 'headers'] as const;
const NOT_WEB_READY_AUDIO = /dts|truehd/i;
const RESOLUTION_LABEL: Record<ParsedRelease['resolution'], string> = {
  '2160p': '4K',
  '1440p': '1440p',
  '1080p': '1080p',
  '720p': '720p',
  '480p': '480p',
  SD: 'SD',
  unknown: '?',
};

const present = (value: string | undefined): value is string => typeof value === 'string' && value.length > 0;

function ownCopy(item: FormatItem): PlayableCopy {
  const hash = infoHashOf(item);
  const copy: PlayableCopy = {};
  if (hash !== undefined) copy.infoHash = hash;
  const fileIdx = fileIdxOf(item);
  if (fileIdx !== undefined) copy.fileIdx = fileIdx;
  if (item.hoster !== undefined && isDirect(item)) {
    copy.url = item.raw.url;
    copy.hoster = item.hoster;
  }
  const filename = item.raw.filename || item.raw.title || undefined;
  if (filename !== undefined) copy.filename = filename;
  const size = sizeOf(item);
  if (size !== undefined) copy.size = size;
  return copy;
}

function playableCopies(item: FormatItem): PlayableCopy[] {
  const source = item.copies !== undefined && item.copies.length > 0 ? item.copies : [ownCopy(item)];
  const seen = new Set<string>();
  const out: PlayableCopy[] = [];
  for (const copy of source) {
    const hoster = copy.url !== undefined && copy.hoster !== undefined;
    if (copy.infoHash === undefined && !hoster) continue;
    const key = hoster ? `url:${copy.url}` : `hash:${copy.infoHash?.toLowerCase()}:${copy.fileIdx ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(copy);
  }
  return out;
}

function toPlayCopy(copy: PlayableCopy): PlayCopy {
  const out: PlayCopy = {};
  if (copy.infoHash !== undefined) out.infoHash = copy.infoHash;
  if (copy.fileIdx !== undefined) out.fileIdx = copy.fileIdx;
  if (copy.url !== undefined && copy.hoster !== undefined) {
    out.url = copy.url;
    out.kind = 'hoster';
  }
  if (copy.fileIdx !== undefined) {
    if (copy.filename !== undefined && copy.filename.length <= 512) out.filename = copy.filename;
    if (copy.size !== undefined && Number.isSafeInteger(copy.size)) out.size = copy.size;
  }
  if (copy.privateTorrent === true && copy.infoHash !== undefined && copy.guid !== undefined) {
    out.guid = copy.guid;
    out.privateTorrent = true;
  }
  return out;
}

function targetOf(item: FormatItem, opts: FormatOptions): Target | undefined {
  const url = item.raw.url;
  if (url !== undefined && url.length > 0 && (item.hoster === undefined || !opts.hasDebrid)) {
    return { kind: 'direct', url };
  }
  if (opts.clientDebrid === true) {
    const copies = playableCopies(item)
      .filter((copy) => copy.infoHash !== undefined && copy.privateTorrent !== true)
      .map(toPlayCopy);
    return copies.length === 0 ? undefined : { kind: 'client', copies };
  }
  if (!opts.hasDebrid) return undefined;
  const copies = playableCopies(item).map(toPlayCopy);
  if (copies.length === 0) return undefined;
  const token = encodeCopiesToken(copies, {
    secret: opts.secret,
    season: opts.season,
    episode: opts.episode,
    releasedAt: opts.releaseDate,
    ageFr: opts.certificationFr,
  });
  const base = opts.playBaseUrl.replace(/\/+$/, '');
  const playUrl = `${base}/${encodeURIComponent(opts.configToken)}/play/c/${encodeURIComponent(token)}`;
  return { kind: 'play', url: playUrl, direct: item.hoster !== undefined };
}

function languagesOf(item: FormatItem): StreamView['languages'] {
  const verified = new Set(item.verifiedLanguages ?? []);
  const codes = [...new Set<string>([...item.parsed.languages, ...verified])];
  return codes.map((code) => ({ code, verified: verified.has(code) }));
}

function audioLabelOf(item: FormatItem): string | undefined {
  const label = [item.parsed.channels, ...item.parsed.audio].filter(present).join(' ');
  return label.length > 0 ? label : undefined;
}

function viewOf(item: FormatItem, opts: FormatOptions, target: Target, copyCount: number): StreamView {
  const { parsed } = item;
  const size = sizeOf(item);
  const view: StreamView = {
    resolutionLabel: RESOLUTION_LABEL[parsed.resolution],
    source: parsed.source === 'unknown' ? '' : parsed.source,
    hdr: parsed.hdr,
    languages: languagesOf(item),
    copies: copyCount,
    videoCodec: parsed.codec === 'unknown' ? undefined : parsed.codec,
    audioLabel: audioLabelOf(item),
    group: parsed.group,
    filename: item.raw.filename || item.raw.title || undefined,
    cached: item.cached === true,
    direct: target.kind === 'direct' || (target.kind === 'play' && target.direct),
    debrid: target.kind === 'client' || (target.kind === 'play' && !target.direct),
    seeders: seedersOf(item),
    fallbackLanguage: item.languageFallback === true,
    indexers: item.indexers ?? [],
    origins: item.origins,
    hoster: item.hoster,
  };
  view.sizeBytes = size;
  view.bitrateMbps = bitrateMbps(size, opts.runtimeSeconds);
  return view;
}

function languageInfo(parsed: ParsedRelease): { label: string; code: string } {
  if (parsed.frVariant !== undefined) return { label: parsed.frVariant, code: parsed.frVariant.toLowerCase() };
  if (parsed.multi || parsed.languages.includes('multi')) return { label: 'MULTi', code: 'multi' };
  if (parsed.languages.includes('fr')) return { label: 'VF', code: 'fr' };
  if (parsed.subsFr) return { label: 'VOSTFR', code: 'vostfr' };
  return { label: 'VO', code: 'vo' };
}

function notWebReady(parsed: ParsedRelease): boolean {
  return (
    parsed.codec === 'HEVC' ||
    parsed.codec === 'AV1' ||
    parsed.source === 'REMUX' ||
    parsed.audio.some((audio) => NOT_WEB_READY_AUDIO.test(audio))
  );
}

function estimateBitrateKbps(bytes: number | undefined, runtimeSeconds: number | undefined): number | null {
  if (bytes === undefined || runtimeSeconds === undefined || runtimeSeconds <= 0) return null;
  return Math.round((bytes * 8) / runtimeSeconds / 1000);
}

function behaviorHintsOf(item: FormatItem, target: Target): Record<string, unknown> {
  const { parsed } = item;
  const hints: Record<string, unknown> = {};
  const filename = item.raw.filename || item.raw.title;
  if (filename) hints.filename = filename;
  const size = sizeOf(item);
  if (size !== undefined) hints.videoSize = size;
  hints.bingeGroup = `lastaddon|${parsed.resolution}|${languageInfo(parsed).code}|${parsed.source}`;
  hints.notWebReady = notWebReady(parsed);
  if (target.kind === 'direct' && item.raw.behaviorHints) {
    for (const key of UPSTREAM_HINT_KEYS) {
      const value = item.raw.behaviorHints[key];
      if (value !== undefined) hints[key] = value;
    }
  }
  return hints;
}

function laststreamOf(item: FormatItem, opts: FormatOptions, copyCount: number, bitrate: number | undefined): Record<string, unknown> {
  const { parsed } = item;
  const size = sizeOf(item);
  return {
    resolution: parsed.resolution,
    height: parsed.height,
    source: parsed.source,
    codec: parsed.codec,
    hdr: parsed.hdr,
    languages: parsed.languages,
    frVariant: parsed.frVariant,
    sizeBytes: size,
    cached: item.cached === true,
    seeders: seedersOf(item),
    score: item.score,
    estBitrateKbps: estimateBitrateKbps(size, opts.runtimeSeconds),
    bitrateMbps: bitrate === undefined ? null : Math.round(bitrate * 10) / 10,
    copies: copyCount,
    verifiedLanguages: item.verifiedLanguages ?? [],
    certification: opts.certificationFr ?? null,
    indexers: item.indexers ?? [],
    origins: item.origins ?? (item.indexers ?? []).map((name) => ({ kind: 'indexer', name })),
    ...(item.languageFallback === true ? { languageFallback: true } : {}),
    ...(parsed.scope?.pack !== undefined ? { pack: parsed.scope.pack } : {}),
    ...(parsed.packSizeBytes !== undefined ? { packSizeBytes: parsed.packSizeBytes, sizeEstimated: true } : {}),
    ...(parsed.scope?.episode !== undefined ? { episode: parsed.scope.episode } : {}),
  };
}

function clientInfoOf(copies: readonly PlayCopy[], opts: FormatOptions): Record<string, unknown> {
  return {
    copies: copies.slice(0, MAX_CLIENT_COPIES).map((copy) => ({
      infoHash: copy.infoHash,
      ...(copy.fileIdx !== undefined ? { fileIdx: copy.fileIdx } : {}),
      ...(copy.filename !== undefined ? { filename: copy.filename } : {}),
      ...(copy.size !== undefined ? { size: copy.size } : {}),
    })),
    ...(opts.season !== undefined ? { season: opts.season } : {}),
    ...(opts.episode !== undefined ? { episode: opts.episode } : {}),
  };
}

function formatOne(item: FormatItem, opts: FormatOptions): StremioStream | undefined {
  let target: Target | undefined;
  try {
    target = targetOf(item, opts);
  } catch {
    return undefined;
  }
  if (target === undefined) return undefined;

  const copyCount = Math.max(item.copies?.length ?? 0, 1);
  const view = viewOf(item, opts, target, copyCount);
  const rendered = renderTemplate(opts.template ?? 'detaille', view);
  const stream: StremioStream = {
    name: rendered.name,
    description: rendered.description,
    behaviorHints: behaviorHintsOf(item, target),
    laststream: laststreamOf(item, opts, copyCount, view.bitrateMbps),
  };

  if (target.kind === 'client') {
    const lead = target.copies[0] as PlayCopy;
    stream.infoHash = lead.infoHash;
    if (lead.fileIdx !== undefined) stream.fileIdx = lead.fileIdx;
    stream.behaviorHints = { ...stream.behaviorHints, lastDebrid: 'client' };
    stream.laststream = { ...stream.laststream, client: clientInfoOf(target.copies, opts) };
    return stream;
  }
  stream.url = target.url;
  return stream;
}

export function formatStreams(items: readonly FormatItem[], opts: FormatOptions): StremioStream[] {
  const streams: StremioStream[] = [];
  const ordered = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => Number(b.item.cached === true) - Number(a.item.cached === true) || a.index - b.index)
    .map(({ item }) => item);
  for (const item of ordered) {
    if (streams.length >= opts.maxResults) break;
    const stream = formatOne(item, opts);
    if (stream) streams.push(stream);
  }
  return streams;
}
