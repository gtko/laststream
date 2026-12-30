import type { DialogSource } from './dialogFind';
import { findInSources } from './dialogFind';

const REFINE_SCORE = 0.62;
export const REFINE_MAX_SHIFT = 9 * 60;
const REFINE_MIN_SHIFT = 3;

export interface SceneLaunch {
  lines: string[];
  at: number | null;
  before: number;
  after: number;
  open?: boolean;
}

export { SCENE_SEARCH_STOP } from './durationCheck';

export function sceneLaunchOf(opts: Record<string, unknown> | undefined | null): SceneLaunch | null {
  const s = opts && typeof opts.scene === 'object' && opts.scene ? (opts.scene as Partial<SceneLaunch>) : null;
  if (!s || !Array.isArray(s.lines) || (typeof s.at !== 'number' && s.at !== null) || typeof s.before !== 'number' || typeof s.after !== 'number') return null;
  const lines = s.lines.filter((l): l is string => typeof l === 'string' && l.trim() !== '');
  if (!lines.length) return null;
  return { lines, at: s.at, before: s.before, after: s.after, ...(s.open === true ? { open: true } : {}) };
}

export function refinedAt(sources: readonly DialogSource[], scene: SceneLaunch): number | null {
  const at = scene.at;
  let best: { time: number; score: number } | null = null;
  for (const line of scene.lines) {
    for (const r of findInSources(sources, line, 5)) {
      if (r.score < REFINE_SCORE) continue;
      if (at === null) {
        if (!best || r.score > best.score || (r.score === best.score && r.time < best.time)) best = r;
        continue;
      }
      if (Math.abs(r.time - at) > REFINE_MAX_SHIFT) continue;
      if (!best || Math.abs(r.time - at) < Math.abs(best.time - at)) best = r;
    }
  }
  return best ? best.time : null;
}

export function refinedWindow(scene: SceneLaunch, at: number | null): { start: number; stop: number; at: number } | null {
  if (at === null || (scene.at !== null && Math.abs(at - scene.at) < REFINE_MIN_SHIFT)) return null;
  return { start: Math.max(0, Math.round(at - scene.before)), stop: Math.round(at + scene.after), at };
}
