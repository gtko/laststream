/* Débit des téléchargements pour l'écran #/downloads (LAST-1697) : fonctions pures, sans I/O ni DOM.
 * Le gestionnaire ne mesure pas le débit : l'écran échantillonne les octets reçus (une fois par seconde) et en déduit
 * le débit courant, l'historique du graphe et le temps restant. */
import { t } from '../i18n';

/** Fenêtre de lissage du débit d'un téléchargement (les morceaux arrivent par paquets de plusieurs Mo). */
const RATE_WINDOW_MS = 10_000;
/** Points gardés pour le graphe : une minute à raison d'un point par seconde. */
export const GRAPH_POINTS = 60;

interface Sample { t: number; bytes: number }

/** Vrai quand la plus ancienne mesure peut partir : il en reste deux et la deuxième couvre déjà la fenêtre. */
const staleHead = (list: readonly Sample[], now: number): boolean => list.length > 2 && now - (list[1]?.t ?? now) >= RATE_WINDOW_MS;

/** Mesure du débit par téléchargement et au total, à partir d'échantillons d'octets reçus. */
export class SpeedMeter {
  private readonly samples = new Map<string, Sample[]>();
  /** Débit total (octets/s) à chaque seconde échantillonnée, du plus ancien au plus récent. */
  readonly history: number[] = [];
  private lastTotal: Sample | null = null;

  /**
   * Enregistre l'état à l'instant `now` : `active` liste les octets reçus par téléchargement en cours. Un téléchargement
   * absent de `active` (en pause, terminé) perd ses échantillons : sa reprise repart d'une mesure neuve.
   */
  sample(active: ReadonlyMap<string, number>, now: number): void {
    for (const id of [...this.samples.keys()]) if (!active.has(id)) this.samples.delete(id);
    let total = 0;
    let delta = 0;
    for (const [id, bytes] of active) {
      const list = this.samples.get(id) ?? [];
      const last = list[list.length - 1];
      // Octets en baisse (reprise depuis le magasin, fichier relancé) : la mesure repart de zéro.
      if (last && bytes < last.bytes) list.length = 0;
      else if (last) delta += bytes - last.bytes;
      list.push({ t: now, bytes });
      while (staleHead(list, now)) list.shift();
      this.samples.set(id, list);
      total += bytes;
    }
    const prev = this.lastTotal;
    const rate = prev && now > prev.t ? Math.max(0, (delta * 1000) / (now - prev.t)) : 0;
    this.lastTotal = { t: now, bytes: total };
    this.history.push(rate);
    while (this.history.length > GRAPH_POINTS) this.history.shift();
  }

  /** Débit lissé d'un téléchargement (octets/s), null tant qu'il n'y a pas deux mesures. */
  rate(id: string): number | null {
    const list = this.samples.get(id);
    const first = list?.[0];
    const last = list?.[list.length - 1];
    if (!first || !last || last.t <= first.t) return null;
    return Math.max(0, ((last.bytes - first.bytes) * 1000) / (last.t - first.t));
  }

  /** Débit total le plus récent (octets/s). */
  current(): number {
    return this.history[this.history.length - 1] ?? 0;
  }

  /** Débit maximal de l'historique (octets/s). */
  peak(): number {
    return this.history.reduce((m, v) => Math.max(m, v), 0);
  }

  reset(): void {
    this.samples.clear();
    this.history.length = 0;
    this.lastTotal = null;
  }
}

const SPEED_UNITS = ['o/s', t('Ko/s'), t('Mo/s'), t('Go/s')];

/** Débit lisible en français, base 1024 : « 12,4 Mo/s », « 820 Ko/s », « 0 o/s ». */
export function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '0 o/s';
  let value = bytesPerSecond;
  let unit = 0;
  while (value >= 1024 && unit < SPEED_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const text = unit === 0 || value >= 100 ? String(Math.round(value)) : (Math.round(value * 10) / 10).toFixed(1).replace(/\.0$/, '').replace('.', ',');
  return `${text} ${SPEED_UNITS[unit]}`;
}

/** Secondes restantes, null quand le débit ou la taille manquent. */
export function etaSeconds(bytesDone: number, bytesTotal: number | undefined, rate: number | null): number | null {
  if (!bytesTotal || bytesTotal <= 0 || rate === null || rate <= 0) return null;
  const left = Math.max(0, bytesTotal - bytesDone);
  return Math.ceil(left / rate);
}

/** Durée lisible : « 1 h 12 min », « 4 min 10 s », « 35 s ». Au-delà de 99 h : « plus de 99 h ». */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s >= 99 * 3600) return t('plus de 99 h');
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return m > 0 ? `${h} h ${m} min` : `${h} h`;
  if (m > 0) return m >= 10 || sec === 0 ? `${m} min` : `${m} min ${sec} s`;
  return `${sec} s`;
}

/**
 * Tracé du graphe de débit dans une boîte `width` × `height` : ligne et surface (chemins SVG). L'échelle suit le maximum
 * de la série (au moins `floor` octets/s pour qu'un débit faible ne remplisse pas tout le graphe).
 */
export function graphPaths(history: readonly number[], width: number, height: number, floor = 1024 * 1024): { line: string; area: string; max: number } {
  const max = Math.max(floor, ...history);
  const n = GRAPH_POINTS;
  const step = width / (n - 1);
  // Les points les plus récents sont à droite : une série courte se cale sur le bord droit.
  const offset = n - history.length;
  const pts = history.map((v, i) => {
    const x = (offset + i) * step;
    const y = height - (Math.max(0, v) / max) * (height - 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  if (!pts.length) return { line: '', area: '', max };
  const line = 'M' + pts.join(' L');
  const firstX = (offset * step).toFixed(1);
  const area = `${line} L${width.toFixed(1)},${height} L${firstX},${height} Z`;
  return { line, area, max };
}
