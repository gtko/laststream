import type { QualityGroupKey } from '../data/sources';
import { getResolutionCap, type ResolutionCap } from '../data/prefs';
import { nativeScreenShortSide } from './nativeScreen';

export const GROUP_HEIGHT: Record<QualityGroupKey, number> = { '2160p': 2160, '1440p': 1440, '1080p': 1080, '720p': 720, SD: 480, other: 0 };

export function capLabel(height: number): string {
  return height >= 2160 ? '4K' : height === 1440 ? '2K' : height + 'p';
}

export function capHeightOf(setting: ResolutionCap, screenShortSidePx: number | null): number | null {
  if (setting !== 'auto') return parseInt(setting, 10);
  if (screenShortSidePx === null || !Number.isFinite(screenShortSidePx) || screenShortSidePx <= 0) return null;
  if (screenShortSidePx <= 1200) return 1080;
  if (screenShortSidePx <= 1600) return 1440;
  return 2160;
}

export function screenShortSide(): number | null {
  const native = nativeScreenShortSide();
  if (native !== null) return native;
  const s = globalThis.screen;
  if (!s || !(s.width > 0) || !(s.height > 0)) return null;
  const ratio = globalThis.devicePixelRatio > 0 ? globalThis.devicePixelRatio : 1;
  return Math.round(Math.min(s.width, s.height) * ratio);
}

export function currentCapHeight(): number | null {
  return capHeightOf(getResolutionCap(), screenShortSide());
}

export interface CapResult<T> {
  pool: T[];
  hidden: number;
  above: QualityGroupKey | null;
}

export function capViews<T extends { group: QualityGroupKey }>(views: readonly T[], capHeight: number | null): CapResult<T> {
  if (capHeight === null) return { pool: [...views], hidden: 0, above: null };
  const over = (v: T): boolean => GROUP_HEIGHT[v.group] > capHeight;
  const under = views.filter((v) => !over(v));
  if (under.some((v) => v.group !== 'other') || (under.length > 0 && !views.some(over))) {
    return { pool: under, hidden: views.length - under.length, above: null };
  }
  const aboveViews = views.filter(over);
  if (!aboveViews.length) return { pool: [...views], hidden: 0, above: null };
  const nearest = aboveViews.reduce((m, v) => (GROUP_HEIGHT[v.group] < GROUP_HEIGHT[m.group] ? v : m)).group;
  return { pool: aboveViews.filter((v) => v.group === nearest), hidden: views.length - aboveViews.filter((v) => v.group === nearest).length, above: nearest };
}

export const overCap = (group: QualityGroupKey, capHeight: number | null): boolean => capHeight !== null && GROUP_HEIGHT[group] > capHeight;
