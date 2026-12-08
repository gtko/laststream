import type { Cue } from './subs';
import { t as tr } from '../i18n';

/* Synchronisation des sous-titres : calage décalage + vitesse, suggestion PAL (25 / 23,976 i/s), recherche automatique
 * du décalage par corrélation avec l'activité de parole de la piste audio. Fonctions pures, testées. */

/** Heure de la vidéo (s) → heure du fichier de sous-titres, avec décalage manuel et rapport de vitesse. */
export function subtitleTime(videoTime: number, offset: number, rate: number): number {
  return (videoTime - offset) / (rate > 0 ? rate : 1);
}

/** Heure de la vidéo où une cue du fichier de sous-titres doit apparaître. */
export function videoTimeOfCue(cueTime: number, offset: number, rate: number): number {
  return cueTime * (rate > 0 ? rate : 1) + offset;
}

/**
 * Heure de la vidéo (lecture) pour un instant du fichier d'origine : les fichiers dont le premier paquet est à
 * `fileStart` secondes (MKV, TS) sont lus par le navigateur à partir de 0, alors que les sous-titres extraits par le serveur
 * gardent l'heure du fichier. Les flux HLS WebVTT sont, eux, recalés par hls.js (carte de temps du premier fragment).
 */
export function fileTimeToPlayback(fileTime: number, fileStart: number): number {
  return fileTime - fileStart;
}

export interface RateChoice {
  id: 'none' | 'pal-down' | 'pal-up';
  /** Rapport appliqué : heure vidéo = heure sous-titre × ratio. */
  ratio: number;
  label: string;
}

const FILM = 24000 / 1001; // 23,976 i/s
const NO_RATE: RateChoice = { id: 'none', ratio: 1, label: tr('Aucune') };
const PAL_UP: RateChoice = { id: 'pal-up', ratio: FILM / 25, label: '23,976 → 25 i/s' };

export const RATE_CHOICES: readonly RateChoice[] = [
  NO_RATE,
  { id: 'pal-down', ratio: 25 / FILM, label: '25 → 23,976 i/s' },
  PAL_UP,
];

export function rateChoice(id: string): RateChoice {
  return RATE_CHOICES.find((r) => r.id === id) ?? NO_RATE;
}

/**
 * Suggestion de correction de vitesse d'après la dernière cue et la durée de la vidéo : des sous-titres plus longs que la
 * vidéo trahissent un calage sur 23,976 i/s alors que le fichier est en 25 i/s (et l'inverse). Renvoie `none` si les
 * durées concordent à 1,5 % près ou si aucune correction ne rend la fin des sous-titres plausible.
 */
export function suggestRate(lastCueEnd: number, duration: number): RateChoice {
  if (!(lastCueEnd > 0) || !(duration > 0)) return NO_RATE;
  const ratio = lastCueEnd / duration;
  // Sous-titres qui finissent après la fin du film : trop longs, il faut les comprimer.
  if (ratio > 1.015) {
    return lastCueEnd * PAL_UP.ratio <= duration + 1 ? PAL_UP : NO_RATE;
  }
  return NO_RATE;
}

// ---------- Synchronisation automatique ----------

export interface LevelSample {
  /** Heure de la vidéo (s). */
  t: number;
  /** Niveau sonore dans la bande de la voix (0 à 1). */
  v: number;
}

export interface SyncResult {
  offset: number;
  rate: number;
  /** Écart d'activité sonore entre l'intérieur et l'extérieur des cues (0 à 1). */
  score: number;
  /** Écart avec la médiane des autres hypothèses : plus il est grand, plus le résultat est sûr. */
  confidence: number;
}

export interface SyncOptions {
  maxShift?: number;
  /** Centre de la recherche (s) : on cherche dans [center - maxShift, center + maxShift]. */
  center?: number;
  step?: number;
  rates?: readonly number[];
  gridStep?: number;
}

/** Ramène des mesures irrégulières sur une grille régulière (valeur la plus forte par case) et binarise la parole. */
export function speechGrid(samples: readonly LevelSample[], step: number): { t0: number; active: Uint8Array } {
  if (!samples.length) return { t0: 0, active: new Uint8Array(0) };
  const t0 = Math.floor(Math.min(...samples.map((s) => s.t)) / step) * step;
  const t1 = Math.max(...samples.map((s) => s.t));
  const n = Math.max(1, Math.ceil((t1 - t0) / step) + 1);
  const level = new Float32Array(n).fill(-1);
  for (const s of samples) {
    const i = Math.round((s.t - t0) / step);
    if (i >= 0 && i < n && s.v > (level[i] ?? -1)) level[i] = s.v;
  }
  const seen = Array.from(level).filter((x) => x >= 0).sort((a, b) => a - b);
  if (!seen.length) return { t0, active: new Uint8Array(n) };
  // Seuil adaptatif : au-dessus du bruit de fond (25e centile) d'une marge qui suit la dynamique du signal.
  const lo = seen[Math.floor(seen.length * 0.25)] ?? 0;
  const hi = seen[Math.floor(seen.length * 0.9)] ?? lo;
  const thr = lo + (hi - lo) * 0.35;
  const active = new Uint8Array(n);
  level.forEach((x, i) => { active[i] = x >= 0 ? (x > thr ? 1 : 0) : 2; }); // 2 : pas de mesure
  return { t0, active };
}

/**
 * Cherche le décalage (et le rapport de vitesse) qui font coïncider les cues avec la parole : on maximise, sur les instants
 * mesurés, la part d'activité sonore dans les cues moins celle hors des cues.
 */
export function findSync(samples: readonly LevelSample[], cues: readonly Pick<Cue, 'start' | 'end'>[], opts: SyncOptions = {}): SyncResult | null {
  const maxShift = opts.maxShift ?? 30;
  const step = opts.step ?? 0.1;
  const gridStep = opts.gridStep ?? 0.1;
  const rates = opts.rates ?? [1];
  const { t0, active } = speechGrid(samples, gridStep);
  const points: Array<{ t: number; a: number }> = [];
  active.forEach((a, i) => { if (a !== 2) points.push({ t: t0 + i * gridStep, a }); });
  if (points.length < 200 || !cues.length) return null;
  const sorted = [...cues].sort((a, b) => a.start - b.start);
  const starts = sorted.map((c) => c.start);
  let maxEnd = 0;
  const prefixEnd = sorted.map((c) => (maxEnd = Math.max(maxEnd, c.end)));
  const inCue = (x: number): boolean => {
    let lo = 0;
    let hi = starts.length - 1;
    let best = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if ((starts[m] ?? Infinity) <= x) { best = m; lo = m + 1; } else hi = m - 1;
    }
    return (prefixEnd[best] ?? -Infinity) > x;
  };
  const results: SyncResult[] = [];
  const center = opts.center ?? 0;
  const score = (off: number, rate: number): void => {
    let inA = 0;
    let inN = 0;
    let outA = 0;
    let outN = 0;
    for (const p of points) {
      if (inCue((p.t - off) / rate)) { inN++; inA += p.a; } else { outN++; outA += p.a; }
    }
    if (inN < 20 || outN < 20) return;
    results.push({ offset: Math.round(off * 100) / 100, rate, score: inA / inN - outA / outN, confidence: 0 });
  };
  // Grande plage (sous-titres décalés d'une minute, générique en plus) : passe grossière puis affinage autour du meilleur.
  const coarse = (2 * maxShift) / step > 600 ? (2 * maxShift) / 600 : step;
  for (const rate of rates) {
    for (let off = center - maxShift; off <= center + maxShift + 1e-9; off += coarse) score(off, rate);
  }
  if (coarse > step && results.length) {
    const top = [...results].sort((a, b) => b.score - a.score).slice(0, 3);
    for (const r of top) for (let off = r.offset - coarse; off <= r.offset + coarse + 1e-9; off += step) score(off, r.rate);
  }
  if (!results.length) return null;
  let best = results.reduce((a, b) => (b.score > a.score ? b : a));
  const scores = results.map((r) => r.score).sort((a, b) => a - b);
  const median = scores[Math.floor(scores.length / 2)] ?? best.score;
  // Une réplique reste affichée après la phrase (temps de lecture) : tous les décalages où la voix tient dans les répliques ont
  // presque le même score. Le bon est le plus tardif de ce plateau (réplique qui commence avec la voix) ; le plus tôt ferait
  // apparaître les sous-titres jusqu'à 1 ou 2 s en avance.
  const tol = Math.max(0.004, best.score * 0.02);
  const plateau = new Map<number, number>();
  for (let off = best.offset - 3; off <= best.offset + 3 + 1e-9; off += step) score(off, best.rate);
  for (const r of results) if (r.rate === best.rate) plateau.set(Math.round(r.offset / step), Math.max(plateau.get(Math.round(r.offset / step)) ?? -Infinity, r.score));
  let k = Math.round(best.offset / step);
  while ((plateau.get(k + 1) ?? -Infinity) >= best.score - tol) k++;
  if (k !== Math.round(best.offset / step)) best = { ...best, offset: Math.round(k * step * 100) / 100 };
  return { ...best, confidence: best.score - median };
}

/** Résultat assez net pour être appliqué sans demander ? */
export function syncTrusted(r: SyncResult | null): r is SyncResult {
  return !!r && r.score >= 0.12 && r.confidence >= 0.12;
}
