import type { ParsedRelease, RawStream } from '../types.js';
import { parseLanguages } from './language.js';
import { extractInfoHash, parseSeeders, parseSize } from './meta.js';
import { releaseScope } from './scope.js';
import { parseVideo, type VideoInfo } from './video.js';

const nonEmpty = (value: string | undefined): value is string => typeof value === 'string' && value.trim() !== '';

function buildRelease(text: string, video: VideoInfo, title: string | undefined): ParsedRelease {
  const languages = parseLanguages(text);
  const release: ParsedRelease = {
    resolution: video.resolution,
    height: video.height,
    source: video.source,
    codec: video.codec,
    hdr: video.hdr,
    audio: video.audio,
    languages: languages.languages,
    multi: languages.multi,
    subsFr: languages.subsFr,
    title,
  };
  if (video.channels !== undefined) release.channels = video.channels;
  if (video.group !== undefined) release.group = video.group;
  if (languages.frVariant !== undefined) release.frVariant = languages.frVariant;

  const sizeBytes = parseSize(text);
  if (sizeBytes !== undefined) release.sizeBytes = sizeBytes;
  const seeders = parseSeeders(text);
  if (seeders !== undefined) release.seeders = seeders;
  const infoHash = extractInfoHash(text);
  if (infoHash !== undefined) release.infoHash = infoHash;
  return release;
}

export function parseRelease(text: string): ParsedRelease {
  return buildRelease(text, parseVideo(text), text);
}

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];

function streamParts(raw: RawStream): string[] {
  const name = raw.name === raw.sourceName ? undefined : raw.name;
  const lines = [raw.filename, raw.title, name, raw.description]
    .filter(nonEmpty)
    .flatMap((text) => text.split(/\r?\n/))
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return unique(lines);
}

function mergeVideo(infos: readonly VideoInfo[]): VideoInfo {
  const byResolution = infos.find((info) => info.resolution !== 'unknown');
  const bySource = infos.find((info) => info.source !== 'unknown');
  const byCodec = infos.find((info) => info.codec !== 'unknown');
  const merged: VideoInfo = {
    resolution: byResolution?.resolution ?? 'unknown',
    height: byResolution?.height ?? 0,
    source: bySource?.source ?? 'unknown',
    codec: byCodec?.codec ?? 'unknown',
    hdr: unique(infos.flatMap((info) => info.hdr)),
    audio: unique(infos.flatMap((info) => info.audio)),
    tags: unique(infos.flatMap((info) => info.tags)),
  };
  const channels = infos.find((info) => info.channels !== undefined)?.channels;
  if (channels !== undefined) merged.channels = channels;
  const group = infos.find((info) => info.group !== undefined)?.group;
  if (group !== undefined) merged.group = group;
  return merged;
}

export function parseRawStream(raw: RawStream): ParsedRelease {
  const parts = streamParts(raw);
  const title = [raw.filename, raw.title, raw.name].find(nonEmpty);
  const text = parts.join('\n');
  const release = buildRelease(text, mergeVideo(parts.map((part) => parseVideo(part))), title);
  const scope = releaseScope(text);
  if (Object.keys(scope).length > 0) release.scope = scope;

  if (raw.sizeBytes !== undefined) release.sizeBytes = raw.sizeBytes;
  if (raw.seeders !== undefined) release.seeders = raw.seeders;
  if (raw.fileIdx !== undefined) release.fileIdx = raw.fileIdx;

  const structuredHash = nonEmpty(raw.infoHash) ? raw.infoHash.toLowerCase() : undefined;
  const magnetHash = nonEmpty(raw.magnet) ? extractInfoHash(raw.magnet) : undefined;
  const infoHash = structuredHash ?? release.infoHash ?? magnetHash;
  if (infoHash !== undefined) release.infoHash = infoHash;
  return release;
}
