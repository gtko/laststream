import { intlLocale } from '../i18n';

const MIN = 60_000;

export function endsAt(now: number, remainingSec: number, rate = 1): number {
  const r = rate > 0 && Number.isFinite(rate) ? rate : 1;
  return now + (Math.max(0, remainingSec) / r) * 1000;
}

export function clockAt(ts: number, locale: string = intlLocale()): string {
  const d = new Date(Math.round(ts / MIN) * MIN);
  if (/^fr\b/i.test(locale)) return d.getHours() + ' h ' + String(d.getMinutes()).padStart(2, '0');
  try {
    return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(d);
  } catch {
    return d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0');
  }
}

export function playerEndPoint(time: number, duration: number, creditsStart: number | null): number {
  if (creditsStart !== null && creditsStart > 0 && creditsStart < duration && time < creditsStart) return creditsStart;
  return duration;
}

export function playerEndsAt(now: number, time: number, duration: number, creditsStart: number | null, rate = 1): number | null {
  if (!(duration >= 60) || !Number.isFinite(duration)) return null;
  const end = playerEndPoint(time, duration, creditsStart);
  return endsAt(now, end - Math.min(time, end), rate);
}

export function nextMidnight(now: number): number {
  const d = new Date(now);
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

export interface SeriesPlan {
  total: number;
  remainingSec: number;
  seasonEndsAt: number;
  beforeMidnight: number | null;
}

const EVENING_FROM_HOUR = 18;

export function seriesPlan(now: number, episodes: readonly number[], firstWatchedSec = 0): SeriesPlan | null {
  const list = episodes.filter((s) => s > 0);
  if (!list.length) return null;
  const lens = list.map((s, i) => (i === 0 && (episodes[0] ?? 0) > 0 ? Math.max(60, s - Math.max(0, firstWatchedSec)) : s));
  const remainingSec = lens.reduce((a, b) => a + b, 0);
  const hour = new Date(now).getHours();
  let beforeMidnight: number | null = null;
  if (hour >= EVENING_FROM_HOUR) {
    const limit = nextMidnight(now);
    let at = now;
    beforeMidnight = 0;
    for (const s of lens) {
      at += s * 1000;
      if (at > limit) break;
      beforeMidnight += 1;
    }
  }
  return { total: lens.length, remainingSec, seasonEndsAt: now + remainingSec * 1000, beforeMidnight };
}

const LATE_FROM_HOUR = 23;
const LATE_UNTIL_HOUR = 5;

export function isLate(now: number, nextEndsAt: number): boolean {
  const h = new Date(now).getHours();
  if (h >= LATE_FROM_HOUR || h < LATE_UNTIL_HOUR) return true;
  return h >= LATE_FROM_HOUR - 1 && nextEndsAt > nextMidnight(now);
}
