/*
 * Empreinte sonore (« C'est quoi cette musique ? », LAST-1722), sur l'appareil, sans modèle ni service : même principe que
 * Shazam. Le son (mono, 8 kHz) devient un spectrogramme ; on garde les pics les plus forts (« constellation »), puis des paires
 * de pics proches (fréquence 1, fréquence 2, écart de temps) qui forment des clés. Deux sons partagent beaucoup de clés au même
 * décalage de temps s'ils contiennent le même enregistrement, même sous des dialogues ou des bruits. Logique pure, testée.
 */

/** Fréquence d'échantillonnage attendue (Hz) : la musique utile tient sous 4 kHz. */
export const SAMPLE_RATE = 8000;
const FFT_SIZE = 1024;
const HOP = 256;
const BINS = FFT_SIZE / 2;
/** Bandes de fréquence (indices de bins) : un pic au plus par bande et par trame. ~80 Hz à 4 kHz. */
const BANDS: readonly [number, number][] = [[10, 20], [20, 40], [40, 80], [80, 160], [160, 320], [320, 511]];
/** Pic retenu s'il dépasse la moyenne des trames voisines de cette marge (log-magnitude). */
const PEAK_MARGIN = 1.2;
/** Trames de part et d'autre pour le seuil local (≈ 0,5 s). */
const THRESHOLD_SPAN = 16;
/** Zone cible d'une ancre : de 1 à 48 trames après (≈ 1,5 s), à ±96 bins, au plus 6 paires. */
const TARGET_DT = 48;
const TARGET_DF = 96;
const FAN_OUT = 6;

/** Une clé et la trame de son ancre. */
interface Landmark { hash: number; t: number }

/** Durée d'une trame (s). */
const FRAME_SECONDS = HOP / SAMPLE_RATE;

let twiddle: { cos: Float32Array; sin: Float32Array; rev: Uint32Array } | null = null;
let windowFn: Float32Array | null = null;

function tables() {
  if (twiddle && windowFn) return { tw: twiddle, win: windowFn };
  const cos = new Float32Array(FFT_SIZE / 2);
  const sin = new Float32Array(FFT_SIZE / 2);
  for (let i = 0; i < FFT_SIZE / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / FFT_SIZE); sin[i] = -Math.sin((2 * Math.PI * i) / FFT_SIZE); }
  const bits = Math.log2(FFT_SIZE);
  const rev = new Uint32Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) { let r = 0; for (let b = 0; b < bits; b++) r = (r << 1) | ((i >> b) & 1); rev[i] = r; }
  const win = new Float32Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1));
  twiddle = { cos, sin, rev };
  windowFn = win;
  return { tw: twiddle, win };
}

/** Spectrogramme en log-magnitude : une ligne de BINS valeurs par trame. */
function spectrogram(pcm: Float32Array): Float32Array[] {
  const { tw, win } = tables();
  const frames: Float32Array[] = [];
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  for (let start = 0; start + FFT_SIZE <= pcm.length; start += HOP) {
    for (let i = 0; i < FFT_SIZE; i++) { const j = tw.rev[i] as number; re[j] = (pcm[start + i] as number) * (win[i] as number); im[j] = 0; }
    for (let size = 2; size <= FFT_SIZE; size <<= 1) {
      const half = size >> 1;
      const step = FFT_SIZE / size;
      for (let i = 0; i < FFT_SIZE; i += size) {
        for (let k = 0; k < half; k++) {
          const c = tw.cos[k * step] as number, s = tw.sin[k * step] as number;
          const a = i + k, b = a + half;
          const tr = (re[b] as number) * c - (im[b] as number) * s;
          const ti = (re[b] as number) * s + (im[b] as number) * c;
          re[b] = (re[a] as number) - tr; im[b] = (im[a] as number) - ti;
          re[a] = (re[a] as number) + tr; im[a] = (im[a] as number) + ti;
        }
      }
    }
    const row = new Float32Array(BINS);
    for (let k = 0; k < BINS; k++) row[k] = Math.log1p(Math.hypot(re[k] as number, im[k] as number));
    frames.push(row);
  }
  return frames;
}

/** Pics retenus : [trame, bin]. Un par bande et par trame au plus, au-dessus du niveau local de la bande. */
function peaks(spec: readonly Float32Array[]): [number, number][] {
  const n = spec.length;
  // Niveau moyen de chaque bande par trame, puis moyenne glissante dans le temps (seuil local).
  const level = BANDS.map(([lo, hi]) => {
    const per = new Float32Array(n);
    for (let t = 0; t < n; t++) { let s = 0; const row = spec[t] as Float32Array; for (let k = lo; k < hi; k++) s += row[k] as number; per[t] = s / (hi - lo); }
    const smooth = new Float32Array(n);
    let acc = 0, count = 0;
    for (let t = 0; t < Math.min(n, THRESHOLD_SPAN); t++) { acc += per[t] as number; count++; }
    for (let t = 0; t < n; t++) {
      const add = t + THRESHOLD_SPAN, drop = t - THRESHOLD_SPAN - 1;
      if (add < n) { acc += per[add] as number; count++; }
      if (drop >= 0) { acc -= per[drop] as number; count--; }
      smooth[t] = acc / count;
    }
    return smooth;
  });
  const out: [number, number][] = [];
  for (let t = 0; t < n; t++) {
    const row = spec[t] as Float32Array;
    BANDS.forEach(([lo, hi], b) => {
      let best = lo, val = row[lo] as number;
      for (let k = lo + 1; k < hi; k++) if ((row[k] as number) > val) { val = row[k] as number; best = k; }
      // Vrai pic dans le temps aussi : plus fort que la même fréquence aux trames voisines.
      const prev = t > 0 ? (spec[t - 1] as Float32Array)[best] as number : -Infinity;
      const next = t + 1 < n ? (spec[t + 1] as Float32Array)[best] as number : -Infinity;
      if (val >= prev && val >= next && val > ((level[b] as Float32Array)[t] as number) * PEAK_MARGIN) out.push([t, best]);
    });
  }
  return out;
}

/** Clés d'un son : paires (ancre, cible) codées sur 9 + 8 + 6 bits. */
function landmarks(pcm: Float32Array): Landmark[] {
  const pk = peaks(spectrogram(pcm));
  const out: Landmark[] = [];
  for (let i = 0; i < pk.length; i++) {
    const [t1, f1] = pk[i] as [number, number];
    let fan = 0;
    for (let j = i + 1; j < pk.length && fan < FAN_OUT; j++) {
      const [t2, f2] = pk[j] as [number, number];
      const dt = t2 - t1;
      if (dt < 1) continue;
      if (dt > TARGET_DT) break;
      const df = f2 - f1;
      if (Math.abs(df) > TARGET_DF) continue;
      out.push({ hash: (f1 << 14) | ((df + 128) << 6) | dt, t: t1 });
      fan++;
    }
  }
  return out;
}

/** Index des morceaux de référence : clé → [morceau, trame]. */
export class FingerprintIndex {
  private readonly table = new Map<number, number[]>();
  private readonly counts: number[] = [];

  /** Ajoute un morceau (extrait de référence) ; renvoie son numéro. */
  add(pcm: Float32Array): number {
    const id = this.counts.length;
    const marks = landmarks(pcm);
    this.counts.push(marks.length);
    for (const m of marks) {
      let list = this.table.get(m.hash);
      if (!list) { list = []; this.table.set(m.hash, list); }
      list.push(id, m.t);
    }
    return id;
  }

  get size(): number { return this.counts.length; }

  /**
   * Morceaux qui partagent le plus de clés alignées avec `pcm` : pour chacun, le plus grand nombre de clés au même décalage de
   * temps (à une trame près) et ce décalage, en secondes dans l'extrait de référence. Meilleurs d'abord.
   */
  match(pcm: Float32Array): MatchScore[] {
    const marks = landmarks(pcm);
    const hist = new Map<number, Map<number, number>>();
    for (const m of marks) {
      const list = this.table.get(m.hash);
      if (!list) continue;
      for (let i = 0; i < list.length; i += 2) {
        const id = list[i] as number;
        const offset = (list[i + 1] as number) - m.t;
        let h = hist.get(id);
        if (!h) { h = new Map(); hist.set(id, h); }
        h.set(offset, (h.get(offset) ?? 0) + 1);
      }
    }
    const scores: MatchScore[] = [];
    for (const [id, h] of hist) {
      let best = 0, at = 0;
      for (const [offset, count] of h) {
        const total = count + (h.get(offset - 1) ?? 0) + (h.get(offset + 1) ?? 0);
        if (total > best) { best = total; at = offset; }
      }
      scores.push({ id, score: best, offset: at * FRAME_SECONDS, queryMarks: marks.length });
    }
    return scores.sort((a, b) => b.score - a.score);
  }
}

export interface MatchScore {
  id: number;
  /** Clés alignées au meilleur décalage. */
  score: number;
  /** Position de la scène dans l'extrait de référence (s). */
  offset: number;
  /** Clés de la scène. */
  queryMarks: number;
}

/**
 * Verdict : assez de clés alignées, et nettement plus que le deuxième morceau. Banc d'essai (LAST-1722 : 8 morceaux, scènes de
 * 10 s mêlées à des dialogues jusqu'à 12 dB plus forts, filtrées, réverbérées, réencodées en AC-3) : 89 % trouvées quand la
 * scène est dans l'extrait, aucune erreur ; des paroles seules montent à 13 clés alignées, d'où le plancher de 15.
 */
const MIN_SCORE = 15;
const MIN_LEAD = 1.8;

export function verdict(scores: readonly MatchScore[], min = MIN_SCORE, lead = MIN_LEAD): MatchScore | null {
  const [first, second] = scores;
  if (!first || first.score < min) return null;
  if (second && first.score < second.score * lead) return null;
  return first;
}

/** Rééchantillonne par interpolation linéaire : `ratio` > 1 allonge le son (et le rend plus grave). */
export function stretch(pcm: Float32Array, ratio: number): Float32Array {
  const out = new Float32Array(Math.floor(pcm.length * ratio));
  for (let i = 0; i < out.length; i++) {
    const x = i / ratio, j = Math.floor(x), f = x - j;
    out[i] = (pcm[j] as number) * (1 - f) + ((pcm[j + 1] ?? pcm[j]) as number) * f;
  }
  return out;
}

/**
 * Cherche la scène telle quelle, puis ralentie et accélérée de 4 % : un film « PAL » (25 images/s au lieu de 24) joue sa
 * musique 4 % plus vite et plus aigu, ce qui déplace toutes les clés. Meilleur verdict des trois, ou null.
 */
export function identify(index: FingerprintIndex, pcm: Float32Array): MatchScore | null {
  let best: MatchScore | null = null;
  for (const ratio of [1, 25 / 24, 24 / 25]) {
    const v = verdict(index.match(ratio === 1 ? pcm : stretch(pcm, ratio)));
    if (v && (!best || v.score > best.score)) best = v;
    if (best && ratio === 1) break;
  }
  return best;
}
