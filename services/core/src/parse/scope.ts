type PackKind = 'season' | 'complete';

export interface ReleaseScope {
  season?: number;
  episode?: number;
  pack?: PackKind;
  seasons?: { from: number; to: number };
  absolute?: number;
}

const SXE = /(?<![a-z0-9])s(\d{1,3})[ ._-]?e(\d{1,4})(?!\d)/i;
const NXNN = /(?<![\dA-Za-z])(\d{1,2})x(\d{2})(?![\dA-Za-z])/i;
const WORD_EPISODE = /(?:saison|season)[ ._-]?(\d{1,3})\D{0,10}?(?:episode|épisode|ep)[ ._-]?(\d{1,4})(?!\d)/i;
const SEASON_RANGE_TAG = /(?<![a-z0-9])s(\d{1,2})\s*(?:-|~)\s*s?(\d{1,2})(?![0-9])/i;
const SEASON_RANGE_WORD = /(?:saisons?|seasons?)[ ._-]?(\d{1,2})\s*(?:-|~|à|to)\s*(\d{1,2})(?!\d)/i;
const SEASON_WORD = /(?:saison|season)[ ._-]?(\d{1,2})(?!\d)/gi;
const SEASON_TAG = /(?<![a-z0-9])s(\d{1,2})(?![0-9a-z])/gi;
const COMPLETE = /(?<![a-z])(?:int[ée]grale|complete|full[ .-]?series|s[ée]rie[ .-]?compl[èe]te)(?![a-z])/i;
const ABSOLUTE = /(?<!\w)-\s*(\d{2,3})(?:v\d)?(?![\dA-Za-z-])/;

function repairMojibake(text: string): string {
  if (!/[\u00C2\u00C3][\u0080-\u00BF]/.test(text) || /[\u0100-\uFFFF]/.test(text)) return text;
  try {
    const repaired = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(text, (char) => char.charCodeAt(0)));
    return repaired;
  } catch {
    return text;
  }
}

function rangeOf(a: number, b: number): { from: number; to: number } {
  return { from: Math.min(a, b), to: Math.max(a, b) };
}

export function releaseScope(rawText: string): ReleaseScope {
  const text = repairMojibake(rawText);
  const episode = SXE.exec(text) ?? WORD_EPISODE.exec(text) ?? NXNN.exec(text);
  if (episode) return { season: Number(episode[1]), episode: Number(episode[2]) };

  const range = SEASON_RANGE_TAG.exec(text) ?? SEASON_RANGE_WORD.exec(text);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    if (a !== b) return { pack: 'complete', seasons: rangeOf(a, b) };
  }

  const seasons = [...new Set([...text.matchAll(SEASON_WORD), ...text.matchAll(SEASON_TAG)].map((m) => Number(m[1])))];
  if (seasons.length === 1) return { pack: 'season', season: seasons[0] };
  if (seasons.length > 1) return { pack: 'complete', seasons: rangeOf(Math.min(...seasons), Math.max(...seasons)) };

  if (COMPLETE.test(text)) return { pack: 'complete' };

  const absolute = ABSOLUTE.exec(text);
  if (absolute) return { absolute: Number(absolute[1]) };
  return {};
}

export function scopeCovers(scope: ReleaseScope, season: number, episode: number, absolute?: number): boolean {
  if (scope.episode !== undefined) return scope.season === season && scope.episode === episode;
  if (scope.absolute !== undefined) return absolute !== undefined && scope.absolute === absolute;
  if (scope.pack === 'season') return scope.season === season;
  if (scope.pack === 'complete') {
    return scope.seasons === undefined || (season >= scope.seasons.from && season <= scope.seasons.to);
  }
  return false;
}
