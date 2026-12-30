import { isRecord } from '../sources/http.js';
import { CATALOGS } from './catalog.js';
import type { LtContext } from './context.js';
import { type MetaRuntime, type MetaServices, type MetaType, type PrewarmBudget, prewarmFiche } from './meta.js';
import { tmdbGet } from './providers.js';
import { top10Page } from './top10.js';

export const PREWARM_HORIZON_MS = 7 * 3600e3;
export const PREWARM_MAX_TMDB = 300;
export const PREWARM_MAX_MDBLIST = 100;
const PREWARM_REGION = 'FR';

export interface PrewarmTarget {
  type: MetaType;
  tmdbId: number;
}

export interface PrewarmReport {
  targets: number;
  core: number;
  ratings: number;
  failed: number;
}

export function targetsOf(results: readonly unknown[], kind: 'movie' | 'tv' | 'mixed'): PrewarmTarget[] {
  const targets: PrewarmTarget[] = [];
  for (const raw of results) {
    if (!isRecord(raw) || typeof raw.id !== 'number' || !Number.isInteger(raw.id) || raw.id < 1) continue;
    const media = kind === 'mixed' ? raw.media_type : kind;
    if (media === 'movie') targets.push({ type: 'movie', tmdbId: raw.id });
    else if (media === 'tv') targets.push({ type: 'series', tmdbId: raw.id });
  }
  return targets;
}

async function listTargets(ctx: LtContext, token: string, path: string, kind: 'movie' | 'tv' | 'mixed'): Promise<PrewarmTarget[]> {
  try {
    const json = await tmdbGet(ctx, token, path, { page: '1' });
    return targetsOf(isRecord(json) && Array.isArray(json.results) ? json.results : [], kind);
  } catch (err) {
    console.warn(`[lt][meta-prewarm] liste ${path} indisponible (${err instanceof Error ? err.name : 'inconnue'})`);
    return [];
  }
}

export async function collectPrewarmTargets(ctx: LtContext, token: string, now: number): Promise<PrewarmTarget[]> {
  const found: PrewarmTarget[][] = [];
  for (const def of CATALOGS) found.push(await listTargets(ctx, token, def.path, def.kind));
  for (const type of ['movie', 'tv', 'all'] as const) {
    try {
      const page = await top10Page(ctx, token, type, PREWARM_REGION, 1, now);
      found.push(targetsOf(page.results, type === 'all' ? 'mixed' : type));
    } catch (err) {
      console.warn(`[lt][meta-prewarm] top 10 ${type} indisponible (${err instanceof Error ? err.name : 'inconnue'})`);
    }
  }
  const seen = new Set<string>();
  const targets: PrewarmTarget[] = [];
  for (const target of found.flat()) {
    const key = `${target.type}:${target.tmdbId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push(target);
  }
  return targets;
}

export interface PrewarmRuntime {
  meta: MetaRuntime;
  svc: MetaServices;
  horizonMs?: number;
}

export async function prewarmMetaFiches(
  rt: PrewarmRuntime,
  targets: readonly PrewarmTarget[],
  budget: PrewarmBudget = { tmdb: PREWARM_MAX_TMDB, mdblist: PREWARM_MAX_MDBLIST },
): Promise<PrewarmReport> {
  const report: PrewarmReport = { targets: targets.length, core: 0, ratings: 0, failed: 0 };
  for (const target of targets) {
    if (budget.tmdb <= 0 && budget.mdblist <= 0) break;
    try {
      const outcome = await prewarmFiche(rt.meta, rt.svc, target.type, target.tmdbId, rt.horizonMs ?? PREWARM_HORIZON_MS, budget);
      if (outcome.core) report.core += 1;
      if (outcome.ratings) report.ratings += 1;
    } catch (err) {
      report.failed += 1;
      console.warn(`[lt][meta-prewarm] fiche non préchauffée (${err instanceof Error ? err.name : 'inconnue'})`);
    }
  }
  return report;
}
