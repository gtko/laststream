import type { Config } from '../config/schema.js';
import type { Lang, Resolution } from '../types.js';
import { channelRank, channelTarget, detectedAudioFormats } from './audio.js';
import {
  type Candidate,
  compileWords,
  type ContentMeta,
  isDirect,
  languagesFor,
  matchesAnyWord,
  RESOLUTION_RANK,
  rawNameTexts,
  sizeOf,
  wordPattern,
} from './types.js';

const GIB = 1024 ** 3;
const MBIT = 1_000_000;

const THREE_D_WORDS = ['3D', 'SBS', 'HSBS', 'HOU'] as const;

interface TagRule {
  source: string;
  word: RegExp;
}

interface SizeRange {
  minGb?: number;
  maxGb?: number;
}

function isExcludedTag(c: Candidate, rules: readonly TagRule[]): boolean {
  const source = c.parsed.source.toUpperCase();
  const texts = rawNameTexts(c);
  return rules.some((rule) => rule.source === source || texts.some((text) => rule.word.test(text)));
}

function resolutionAllowed(res: Resolution, allowed: ReadonlySet<Resolution>, maxRank: number | undefined): boolean {
  if (res === 'unknown') return true;
  if (!allowed.has(res)) return false;
  return maxRank === undefined || RESOLUTION_RANK[res] <= maxRank;
}

function withinRange(bytes: number, range: SizeRange | undefined): boolean {
  if (!range) return true;
  if (range.minGb !== undefined && bytes < range.minGb * GIB) return false;
  if (range.maxGb !== undefined && bytes > range.maxGb * GIB) return false;
  return true;
}

function sizeAllowed(c: Candidate, config: Config): boolean {
  const bytes = sizeOf(c);
  if (bytes === undefined) return true;
  if (!withinRange(bytes, config.size)) return false;
  const { resolution } = c.parsed;
  return resolution === 'unknown' || withinRange(bytes, config.size.perResolution?.[resolution]);
}

export function bitrateMbps(sizeBytes: number | undefined, runtimeSeconds: number | undefined): number | undefined {
  if (sizeBytes === undefined || !Number.isFinite(sizeBytes)) return undefined;
  if (runtimeSeconds === undefined || !(runtimeSeconds > 0)) return undefined;
  return (sizeBytes * 8) / runtimeSeconds / MBIT;
}

function bitrateAllowed(
  c: Candidate,
  bitrate: Config['filters']['bitrate'],
  runtimeSeconds: number | undefined,
): boolean {
  if (bitrate.minMbps === undefined && bitrate.maxMbps === undefined) return true;
  const mbps = bitrateMbps(sizeOf(c), runtimeSeconds);
  if (mbps === undefined) return true;
  if (bitrate.minMbps !== undefined && mbps < bitrate.minMbps) return false;
  if (bitrate.maxMbps !== undefined && mbps > bitrate.maxMbps) return false;
  return true;
}

function ageAllowed(meta: ContentMeta | undefined, limit: Config['filters']['ageLimit']): boolean {
  if (limit === 'none') return true;
  const certification = meta?.certificationFr;
  return typeof certification === 'number' && certification <= limit;
}

const RELEASE_TIME_ZONE = 'Europe/Paris';
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function releaseDay(now: number): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: RELEASE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function addDays(day: string, n: number): string {
  const ms = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)) + n);
  return new Date(ms).toISOString().slice(0, 10);
}

function releasedAllowed(meta: ContentMeta | undefined, hideUnreleased: boolean, now: number): boolean {
  if (!hideUnreleased || meta?.releaseDate === undefined || !ISO_DAY.test(meta.releaseDate)) return true;
  return meta.releaseDate <= addDays(releaseDay(now), meta.releaseWindowDays ?? 0);
}

function languageAllowed(
  c: Candidate,
  preferred: readonly Lang[],
  acceptVostfr: boolean,
  verifiedOnly: boolean,
): boolean {
  if (preferred.length === 0) return true;
  if (matchesPreferred(c, preferred, verifiedOnly)) return true;
  return acceptVostfr && c.parsed.subsFr;
}

function matchesPreferred(c: Candidate, preferred: readonly Lang[], verifiedOnly: boolean): boolean {
  const langs = languagesFor(c, verifiedOnly);
  return preferred.some((lang) => langs.has(lang));
}

function audioAllowed(c: Candidate, config: Config): boolean {
  const { audio } = config;
  const detected = detectedAudioFormats(c);
  if (audio.unsupportedMode === 'exclude' && audio.unsupportedFormats.some((format) => detected.has(format))) {
    return false;
  }
  if (audio.multichannel.startsWith('require')) {
    const target = channelTarget(audio.multichannel);
    if (target !== undefined && channelRank(c) < target) return false;
  }
  if (audio.atmos === 'require' && !detected.has('Atmos')) return false;
  return true;
}

interface FilterContext {
  meta: ContentMeta | undefined;
  now: number;
}

function applyFilters(cands: Candidate[], config: Config, byLanguage: boolean, { meta, now }: FilterContext): Candidate[] {
  const { filters, languages, resolutions, audio } = config;
  const allowed = new Set<Resolution>(resolutions.allowed);
  const maxRank = resolutions.max === undefined ? undefined : RESOLUTION_RANK[resolutions.max];
  const rules: TagRule[] = config.excludedTags.map((tag) => ({ source: tag.toUpperCase(), word: wordPattern(tag) }));
  const qualities = new Set<string>(filters.qualities);
  const bannedWords = compileWords(filters.bannedWords);
  const threeDWords = filters.allow3d ? [] : compileWords(THREE_D_WORDS);
  const verifiedOnly = audio.verifiedLanguagesOnly;

  return cands.filter((c) => {
    if (!resolutionAllowed(c.parsed.resolution, allowed, maxRank)) return false;
    if (isExcludedTag(c, rules)) return false;
    if (!qualities.has(c.parsed.source)) return false;
    if (!sizeAllowed(c, config)) return false;
    if (!ageAllowed(meta, filters.ageLimit)) return false;
    if (!releasedAllowed(meta, filters.hideUnreleased, now)) return false;
    if (!bitrateAllowed(c, filters.bitrate, meta?.runtimeSeconds)) return false;
    if (matchesAnyWord(c, threeDWords)) return false;
    if (matchesAnyWord(c, bannedWords)) return false;
    if (!audioAllowed(c, config)) return false;
    if (filters.directVerifiedOnly && isDirect(c) && c.directVerified !== true) return false;
    if (verifiedOnly && c.verifiedLanguages === undefined) return false;
    if (byLanguage && !languageAllowed(c, languages.preferred, languages.acceptVostfr, verifiedOnly)) return false;
    if (config.onlyCached && c.cached !== true && !isDirect(c)) return false;
    return true;
  });
}

export function filterCandidates(cands: Candidate[], config: Config, meta: ContentMeta | undefined, now: number): Candidate[] {
  const strict = applyFilters(cands, config, true, { meta, now });
  const { preferred, fallbackToOthers } = config.languages;
  const verifiedOnly = config.audio.verifiedLanguagesOnly;
  if (!fallbackToOthers || preferred.length === 0 || strict.some((c) => matchesPreferred(c, preferred, verifiedOnly))) {
    return strict;
  }
  return applyFilters(cands, config, false, { meta, now }).map((c) => ({ ...c, languageFallback: true }));
}

export function limitPerResolution<T extends Candidate>(ranked: readonly T[], config: Config): T[] {
  const limits = config.filters.maxPerResolution;
  if (limits === undefined) return [...ranked];
  const counts = new Map<Resolution, number>();
  return ranked.filter((item) => {
    const { resolution } = item.parsed;
    const limit = resolution === 'unknown' ? undefined : limits[resolution];
    if (limit === undefined) return true;
    const count = counts.get(resolution) ?? 0;
    if (count >= limit) return false;
    counts.set(resolution, count + 1);
    return true;
  });
}
