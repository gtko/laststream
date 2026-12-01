/*
 * Heure de fin d'un film ou d'un épisode (LAST-1703) : « Fin à 23 h 52 » dans le lecteur, « fini vers 1 h 55 si tu lances
 * maintenant » sur les fiches, « encore 3 épisodes avant minuit » et « saison finie vers 2 h 10 » pour les séries, rappel
 * discret tard le soir avant d'enchaîner l'épisode suivant. Calculs purs, sans DOM : l'heure courante est passée en argument.
 */
import { intlLocale } from '../i18n';

const MIN = 60_000;

/** Instant (ms) où se termine ce qui reste à lire, à la vitesse de lecture donnée. */
export function endsAt(now: number, remainingSec: number, rate = 1): number {
  const r = rate > 0 && Number.isFinite(rate) ? rate : 1;
  return now + (Math.max(0, remainingSec) / r) * 1000;
}

/**
 * Heure locale d'un instant : « 23 h 52 » en français, format de la langue ailleurs (« 11:52 PM », « 23:52 »).
 * Arrondie à la minute la plus proche : une fin à 23 h 51 min 40 s s'affiche 23 h 52.
 */
export function clockAt(ts: number, locale: string = intlLocale()): string {
  const d = new Date(Math.round(ts / MIN) * MIN);
  if (/^fr\b/i.test(locale)) return d.getHours() + ' h ' + String(d.getMinutes()).padStart(2, '0');
  try {
    return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(d);
  } catch {
    return d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0');
  }
}

/**
 * Point de fin de la lecture dans le lecteur : début du générique quand il est repéré (`creditsStart`), sinon la fin du
 * fichier. Une fois le générique commencé, on vise la fin du fichier.
 */
export function playerEndPoint(time: number, duration: number, creditsStart: number | null): number {
  if (creditsStart !== null && creditsStart > 0 && creditsStart < duration && time < creditsStart) return creditsStart;
  return duration;
}

/** Fin de la lecture en cours (ms), ou null si la durée est inconnue, infinie (direct) ou trop courte pour avoir un sens. */
export function playerEndsAt(now: number, time: number, duration: number, creditsStart: number | null, rate = 1): number | null {
  if (!(duration >= 60) || !Number.isFinite(duration)) return null;
  const end = playerEndPoint(time, duration, creditsStart);
  return endsAt(now, end - Math.min(time, end), rate);
}

/** Minuit suivant `now` (heure locale de l'appareil). */
export function nextMidnight(now: number): number {
  const d = new Date(now);
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

export interface SeriesPlan {
  /** Épisodes restants pris en compte. */
  total: number;
  /** Secondes de visionnage restantes. */
  remainingSec: number;
  /** Fin de la saison si on enchaîne tout maintenant (ms). */
  seasonEndsAt: number;
  /** Épisodes qui finissent avant minuit ; null en pleine nuit ou en journée (avant 18 h), où « avant minuit » n'aide pas. */
  beforeMidnight: number | null;
}

/** Heure à partir de laquelle « encore N épisodes avant minuit » est proposé. */
export const EVENING_FROM_HOUR = 18;

/**
 * Programme de la soirée pour une série : `episodes` = durées en secondes des épisodes restants, dans l'ordre, le premier
 * éventuellement entamé (`firstWatchedSec`). Les durées inconnues (≤ 0) sont ignorées. Null s'il ne reste rien.
 */
export function seriesPlan(now: number, episodes: readonly number[], firstWatchedSec = 0): SeriesPlan | null {
  const list = episodes.filter((s) => s > 0);
  if (!list.length) return null;
  const lens = list.map((s, i) => (i === 0 && episodes[0] > 0 ? Math.max(60, s - Math.max(0, firstWatchedSec)) : s));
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

/** Heures du rappel : à partir de 23 h et jusqu'à 5 h ; dès 22 h si l'épisode suivant finirait après minuit. */
export const LATE_FROM_HOUR = 23;
export const LATE_UNTIL_HOUR = 5;

/** Vrai s'il est tard au point de demander « on continue ? » avant d'enchaîner un épisode qui finirait à `nextEndsAt`. */
export function isLate(now: number, nextEndsAt: number): boolean {
  const h = new Date(now).getHours();
  if (h >= LATE_FROM_HOUR || h < LATE_UNTIL_HOUR) return true;
  return h >= LATE_FROM_HOUR - 1 && nextEndsAt > nextMidnight(now);
}
