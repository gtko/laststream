import type { Config, Sort, UnsupportedFormat } from '../config/schema.js';
import type { Lang, ParsedRelease } from '../types.js';
import { channelRank, channelTarget, detectedAudioFormats } from './audio.js';
import {
  type Candidate,
  compileWords,
  type ContentMeta,
  infoHashOf,
  isDirect,
  languagesFor,
  matchesAnyWord,
  RESOLUTION_RANK,
  type Ranked,
  seedersOf,
  SOURCE_RANK,
  sizeOf,
  sourcePriorityOf,
} from './types.js';

const EXACT_FR_VARIANTS: ReadonlySet<string> = new Set(['VFF', 'TRUEFRENCH', 'VF2', 'FRENCH']);
const HDR_FORMATS: ReadonlySet<string> = new Set(['DV', 'HDR10+', 'HDR10']);

const LANGUAGE_MAX = 63;

const W_CACHED = 1;
const W_HDR = W_CACHED * 2;
const W_WORD = W_HDR * 2;
const W_AUDIO = W_WORD * 2;
const W_SOURCE = W_AUDIO * 3;
const W_RESOLUTION = W_SOURCE * 11;
const W_LANGUAGE = W_RESOLUTION * 7;
const W_KEPT = W_LANGUAGE * (LANGUAGE_MAX + 1);

interface Scored {
  kept: boolean;
  language: number;
  score: number;
}

interface ScoringContext {
  preferred: readonly Lang[];
  verifiedOnly: boolean;
  deprioritized: ReadonlySet<UnsupportedFormat>;
  words: readonly RegExp[];
  channelTarget: number | undefined;
  atmosPreferred: boolean;
}

function scoringContext(config: Config): ScoringContext {
  const { audio, filters, languages } = config;
  const deprioritized = audio.unsupportedMode === 'deprioritize' ? audio.unsupportedFormats : [];
  return {
    preferred: languages.preferred,
    verifiedOnly: audio.verifiedLanguagesOnly,
    deprioritized: new Set(deprioritized),
    words: compileWords(filters.preferredWords),
    channelTarget: channelTarget(audio.multichannel),
    atmosPreferred: audio.atmos !== 'none',
  };
}

function levelFor(langs: ReadonlySet<Lang>, parsed: ParsedRelease, preferred: readonly Lang[]): number {
  const index = preferred.findIndex((lang) => langs.has(lang));
  if (index >= 0) {
    const exact = parsed.frVariant !== undefined && EXACT_FR_VARIANTS.has(parsed.frVariant);
    return 2 + 2 * (preferred.length - 1 - index) + (exact ? 1 : 0);
  }
  return parsed.subsFr ? 1 : 0;
}

function scoreParts(c: Candidate, ctx: ScoringContext): Scored {
  const { parsed } = c;
  const detected = detectedAudioFormats(c);
  const kept = ![...detected].some((format) => ctx.deprioritized.has(format));
  const language = Math.min(levelFor(languagesFor(c, ctx.verifiedOnly), parsed, ctx.preferred), LANGUAGE_MAX);
  const hdr = parsed.hdr.some((format) => HDR_FORMATS.has(format)) ? 1 : 0;
  const word = matchesAnyWord(c, ctx.words) ? 1 : 0;
  const audioBonus =
    (ctx.channelTarget !== undefined && channelRank(c) >= ctx.channelTarget ? 1 : 0) +
    (ctx.atmosPreferred && detected.has('Atmos') ? 1 : 0);
  const cached = c.cached === true ? 1 : 0;
  const score =
    (kept ? W_KEPT : 0) +
    language * W_LANGUAGE +
    RESOLUTION_RANK[parsed.resolution] * W_RESOLUTION +
    SOURCE_RANK[parsed.source] * W_SOURCE +
    audioBonus * W_AUDIO +
    word * W_WORD +
    hdr * W_HDR +
    cached * W_CACHED;
  return { kept, language, score };
}

export function computeScore(c: Candidate, config: Config): number {
  return scoreParts(c, scoringContext(config)).score;
}

function compareSize(a: Candidate, b: Candidate, direction: 1 | -1): number {
  const sizeA = sizeOf(a);
  const sizeB = sizeOf(b);
  if (sizeA === undefined || sizeB === undefined) {
    if (sizeA === sizeB) return 0;
    return sizeA === undefined ? 1 : -1;
  }
  return (sizeA - sizeB) * direction;
}

interface Entry {
  ranked: Ranked;
  scored: Scored;
}

function compareEntries(a: Entry, b: Entry, sort: Sort): number {
  if (a.scored.kept !== b.scored.kept) return a.scored.kept ? -1 : 1;
  if (sort === 'default') {
    if (a.scored.score !== b.scored.score) return b.scored.score - a.scored.score;
    const priorityOrder = sourcePriorityOf(a.ranked) - sourcePriorityOf(b.ranked);
    if (priorityOrder !== 0) return priorityOrder;
    const sizeOrder = compareSize(a.ranked, b.ranked, 1);
    if (sizeOrder !== 0) return sizeOrder;
  } else {
    if (a.scored.language !== b.scored.language) return b.scored.language - a.scored.language;
    const sizeOrder = compareSize(a.ranked, b.ranked, sort === 'heaviest' ? -1 : 1);
    if (sizeOrder !== 0) return sizeOrder;
    if (a.scored.score !== b.scored.score) return b.scored.score - a.scored.score;
    const priorityOrder = sourcePriorityOf(a.ranked) - sourcePriorityOf(b.ranked);
    if (priorityOrder !== 0) return priorityOrder;
  }
  return (seedersOf(b.ranked) ?? 0) - (seedersOf(a.ranked) ?? 0);
}

export function rankCandidates(cands: Candidate[], config: Config, _meta?: ContentMeta): Ranked[] {
  const ctx = scoringContext(config);
  const entries: Entry[] = cands.map((c) => {
    const scored = scoreParts(c, ctx);
    return { ranked: { ...c, score: scored.score, tier: RESOLUTION_RANK[c.parsed.resolution] }, scored };
  });
  return entries.sort((a, b) => compareEntries(a, b, config.sort)).map((entry) => entry.ranked);
}

export function selectForCacheCheck(ranked: Ranked[], n: number): string[] {
  const hashes: string[] = [];
  const seen = new Set<string>();
  for (const item of ranked) {
    if (hashes.length >= n) break;
    if (isDirect(item)) continue;
    const hash = infoHashOf(item)?.toLowerCase();
    if (hash === undefined || seen.has(hash)) continue;
    seen.add(hash);
    hashes.push(hash);
  }
  return hashes;
}
