import type { Lang, ParsedRelease, RawStream, Resolution, SourceKind } from '../types.js';

export interface VerifiedAudio {
  lang: string;
  codec: string;
  channels: string;
  atmos: boolean;
}

export function sourcePriorityOf(c: Candidate): number {
  return c.raw.sourcePriority ?? Number.MAX_SAFE_INTEGER;
}

export interface Candidate {
  raw: RawStream;
  parsed: ParsedRelease;
  cached?: boolean;
  languageFallback?: boolean;
  verifiedLanguages?: string[];
  verifiedAudio?: VerifiedAudio[];
  copiesCount?: number;
  directVerified?: boolean;
  hoster?: string;
}

export interface Ranked extends Candidate {
  score: number;
  tier: number;
}

export interface ContentMeta {
  runtimeSeconds?: number;
  certificationFr?: number | 'none';
  releaseDate?: string;
  releaseWindowDays?: number;
}

export const RESOLUTION_RANK: Record<Resolution, number> = {
  '2160p': 6,
  '1440p': 5,
  '1080p': 4,
  '720p': 3,
  '480p': 2,
  SD: 1,
  unknown: 0,
};

export const SOURCE_RANK: Record<SourceKind, number> = {
  REMUX: 10,
  BluRay: 9,
  'WEB-DL': 8,
  WEBRip: 7,
  HDTV: 6,
  DVDRip: 5,
  unknown: 4,
  SCR: 3,
  TS: 2,
  CAM: 1,
};

export function sizeOf(c: Candidate): number | undefined {
  return c.parsed.sizeBytes ?? c.raw.sizeBytes;
}

export function seedersOf(c: Candidate): number | undefined {
  return c.parsed.seeders ?? c.raw.seeders;
}

export function infoHashOf(c: Candidate): string | undefined {
  return c.parsed.infoHash || c.raw.infoHash || undefined;
}

export function fileIdxOf(c: Candidate): number | undefined {
  return c.parsed.fileIdx ?? c.raw.fileIdx;
}

export function isDirect(c: Candidate): boolean {
  return typeof c.raw.url === 'string' && c.raw.url.length > 0;
}

const KNOWN_LANGS: ReadonlySet<string> = new Set<Lang>(['fr', 'en', 'es', 'de', 'it', 'multi', 'original']);

function expandLanguages(values: Iterable<string>): Set<Lang> {
  const langs = new Set<Lang>();
  for (const value of values) {
    if (KNOWN_LANGS.has(value)) langs.add(value as Lang);
  }
  if (langs.has('multi')) {
    langs.add('fr');
    langs.add('original');
  }
  return langs;
}

function effectiveLanguages(parsed: ParsedRelease): Set<Lang> {
  return expandLanguages(parsed.languages);
}

export function languagesFor(c: Candidate, verifiedOnly: boolean): Set<Lang> {
  return verifiedOnly ? expandLanguages(c.verifiedLanguages ?? []) : effectiveLanguages(c.parsed);
}

export function rawNameTexts(c: Candidate): string[] {
  return [c.raw.title, c.raw.filename, c.raw.name].filter((text): text is string => typeof text === 'string');
}

function nameTexts(c: Candidate): string[] {
  const group = c.parsed.group;
  return group === undefined ? rawNameTexts(c) : [...rawNameTexts(c), group];
}

const REGEX_SPECIALS = /[.*+?^${}()|[\]\\]/g;

export function wordPattern(word: string): RegExp {
  const trimmed = word.trim();
  const parts = trimmed.split(/[\s._-]+/u).filter((part) => part.length > 0);
  const body =
    parts.length > 0
      ? parts.map((part) => part.replace(REGEX_SPECIALS, '\\$&')).join('[\\s._-]+')
      : trimmed.replace(REGEX_SPECIALS, '\\$&');
  if (body.length === 0) return /(?!)/u;
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, 'iu');
}

export function compileWords(words: readonly string[]): RegExp[] {
  return words.map(wordPattern);
}

export function matchesAnyWord(c: Candidate, patterns: readonly RegExp[]): boolean {
  if (patterns.length === 0) return false;
  return nameTexts(c).some((text) => patterns.some((pattern) => pattern.test(text)));
}
