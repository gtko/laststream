export interface SeriesRule {
  tz: string;
  weekday: number;
  localTime: string;
  interval: 1 | 2;
  untilAt: number | null;
  anchorStartsAt: number;
}

interface HeureMurale {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const MS_PAR_SECONDE = 1_000;
const MS_PAR_MINUTE = 60_000;
const MS_PAR_JOUR = 86_400_000;
const FORMAT_HEURE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const formateurs = new Map<string, Intl.DateTimeFormat>();

function formateurPour(tz: string): Intl.DateTimeFormat {
  let formateur = formateurs.get(tz);
  if (!formateur) {
    formateur = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formateurs.set(tz, formateur);
  }
  return formateur;
}

export function isValidTimeZone(tz: string): boolean {
  if (typeof tz !== 'string' || tz.length === 0) return false;
  try {
    formateurPour(tz);
    return true;
  } catch {
    return false;
  }
}

function verifierFuseau(tz: string): void {
  if (!isValidTimeZone(tz)) throw new RangeError(`Fuseau horaire invalide : ${tz}`);
}

function heureMurale(tz: string, utcMs: number): HeureMurale {
  const parts = formateurPour(tz).formatToParts(new Date(utcMs));
  const lire = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((part) => part.type === type)?.value);
  return {
    year: lire('year'),
    month: lire('month'),
    day: lire('day'),
    hour: lire('hour'),
    minute: lire('minute'),
    second: lire('second'),
  };
}

function decalageA(tz: string, utcMs: number): number {
  const h = heureMurale(tz, utcMs);
  const murealCommeUtc = Date.UTC(h.year, h.month - 1, h.day, h.hour, h.minute, h.second);
  return murealCommeUtc - Math.floor(utcMs / MS_PAR_SECONDE) * MS_PAR_SECONDE;
}

function numeroJour(y: number, m: number, d: number): number {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) {
    throw new RangeError(`Date invalide : ${y}-${m}-${d}`);
  }
  const ms = Date.UTC(y, m - 1, d);
  const reelle = new Date(ms);
  if (reelle.getUTCFullYear() !== y || reelle.getUTCMonth() !== m - 1 || reelle.getUTCDate() !== d) {
    throw new RangeError(`Date invalide : ${y}-${m}-${d}`);
  }
  return ms / MS_PAR_JOUR;
}

function dateDuNumero(numero: number): { y: number; m: number; d: number } {
  const date = new Date(numero * MS_PAR_JOUR);
  return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
}

function jourDeSemaine(numero: number): number {
  return new Date(numero * MS_PAR_JOUR).getUTCDay();
}

export function zonedToUtc(tz: string, y: number, m: number, d: number, hh: number, mm: number): number {
  verifierFuseau(tz);
  const jour = numeroJour(y, m, d);
  if (!Number.isInteger(hh) || hh < 0 || hh > 23 || !Number.isInteger(mm) || mm < 0 || mm > 59) {
    throw new RangeError(`Heure invalide : ${hh}:${mm}`);
  }
  const murale = jour * MS_PAR_JOUR + (hh * 60 + mm) * MS_PAR_MINUTE;
  const avant = decalageA(tz, murale - MS_PAR_JOUR);
  const apres = decalageA(tz, murale + MS_PAR_JOUR);
  const candidats: number[] = [];
  for (const decalage of new Set([avant, apres])) {
    const instant = murale - decalage;
    if (decalageA(tz, instant) === decalage) candidats.push(instant);
  }
  if (candidats.length > 0) return Math.min(...candidats);
  return murale - avant;
}

export function localSlotOf(tz: string, utcMs: number): { weekday: number; localTime: string } {
  verifierFuseau(tz);
  const h = heureMurale(tz, utcMs);
  return {
    weekday: jourDeSemaine(numeroJour(h.year, h.month, h.day)),
    localTime: `${String(h.hour).padStart(2, '0')}:${String(h.minute).padStart(2, '0')}`,
  };
}

export function nextOccurrences(rule: SeriesRule, from: number, n: number): number[] {
  verifierFuseau(rule.tz);
  if (!Number.isInteger(rule.weekday) || rule.weekday < 0 || rule.weekday > 6) {
    throw new RangeError(`Jour de semaine invalide : ${rule.weekday}`);
  }
  const heure = FORMAT_HEURE.exec(rule.localTime);
  if (heure === null) throw new RangeError(`Heure locale invalide : ${rule.localTime}`);
  if (rule.interval !== 1 && rule.interval !== 2) throw new RangeError(`Intervalle invalide : ${rule.interval}`);
  if (!Number.isFinite(from) || !Number.isFinite(rule.anchorStartsAt)) throw new RangeError('Instant invalide');
  if (rule.untilAt !== null && !Number.isFinite(rule.untilAt)) {
    throw new RangeError(`Fin de série invalide : ${rule.untilAt}`);
  }
  if (!Number.isInteger(n) || n < 0) throw new RangeError(`Nombre d'occurrences invalide : ${n}`);
  if (n === 0) return [];

  const hh = Number(heure[1]);
  const mm = Number(heure[2]);
  const ancre = heureMurale(rule.tz, rule.anchorStartsAt);
  const jourAncre = numeroJour(ancre.year, ancre.month, ancre.day);
  const lundiAncre = jourAncre - ((jourDeSemaine(jourAncre) + 6) % 7);
  const decalage = (rule.weekday + 6) % 7;
  const pas = 7 * rule.interval;

  const depart = heureMurale(rule.tz, from);
  const jourDepart = numeroJour(depart.year, depart.month, depart.day);
  let k = Math.max(0, Math.floor((jourDepart - (lundiAncre + decalage)) / pas) - 1);
  const occurrences: number[] = [];
  while (occurrences.length < n) {
    const { y, m, d } = dateDuNumero(lundiAncre + decalage + pas * k);
    k += 1;
    const instant = zonedToUtc(rule.tz, y, m, d, hh, mm);
    if (rule.untilAt !== null && instant > rule.untilAt) break;
    if (instant > from && instant >= rule.anchorStartsAt) occurrences.push(instant);
  }
  return occurrences;
}
