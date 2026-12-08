/*
 * Personnages dessinés ou numériques (LAST-1719) : calculs purs, sans modèle ni navigateur, partagés par characters.ts
 * (page) et charWorker.ts (calcul des modèles). Deux modèles libres, téléchargés à la demande depuis Hugging Face à une
 * révision figée, puis gardés par le navigateur :
 * - DINOv2-small int8 (onnx-community/dinov2-small, Apache-2.0, 24 Mo) : empreinte d'image, ici d'une tête ;
 * - détecteur de têtes humaines et dessinées (deepghs/anime_head_detection v2.0 n, MIT, 10 Mo).
 *
 * Banc du 2026-12-03 (/mnt/project-files/acteurs-en-pause/banc-personnages) : Spider-Verse, 11 personnages, 75 % de
 * bonnes réponses, 90 % quand la marge avec le 2e dépasse 0,04 ; la Chose (Les 4 Fantastiques) reconnue 4 fois sur 6.
 */

import { val as v } from './num';

export const DINO_URL = 'https://huggingface.co/onnx-community/dinov2-small/resolve/8b1f705a3a7f6f062f6bdd21986c1583d3ef105d/onnx/model_quantized.onnx';
export const HEADS_URL = 'https://huggingface.co/deepghs/anime_head_detection/resolve/06604feee81983792a57c21081e539c0ae229833/head_detect_v2.0_n_yv11/model.onnx';

/** Côté de l'image donnée à DINOv2 (multiple de 14), et au détecteur de têtes. */
export const EMB_SIZE = 224;
export const HEAD_SIZE = 640;
/** Largeur de la couche cachée de DINOv2-small ; l'empreinte met bout à bout le jeton CLS et la moyenne des morceaux. */
const HIDDEN = 384;
export const EMB_DIM = 2 * HIDDEN;

/** Seuil du détecteur : un peu sous celui conseillé (0,365) pour les têtes de trois-quarts ou dans l'ombre. */
const HEAD_THRESHOLD = 0.3;
/** Têtes gardées au plus sur une image (les plus sûres). */
const MAX_HEADS = 6;

/**
 * Nom donné seulement si le personnage devance le 2e d'au moins cette marge (cosinus) : 9 réponses justes sur 10 au banc.
 * En dessous, la tête reste « non identifiée » avec les personnages qui lui ressemblent, à choisir.
 */
const MARGIN = 0.04;
/** Marge au-delà de laquelle le nom est donné sans pourcentage (sûr) ; entre les deux, nom probable avec son score. */
const SURE_MARGIN = 0.08;
/** Ressemblance minimale (cosinus) pour nommer : les bonnes réponses du banc sont au-dessus de 0,57 neuf fois sur dix. */
const MIN_SCORE = 0.5;

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

/** Pixels RGBA (ligne par ligne) en plans R, G, B séparés ; `normalize` : centrés-réduits comme à l'entraînement de DINOv2. */
export function rgbaToChw(rgba: ArrayLike<number>, width: number, height: number, normalize: boolean): Float32Array {
  const n = width * height;
  const out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      const x = v(rgba, i * 4 + c) / 255;
      out[c * n + i] = normalize ? (x - v(MEAN, c)) / v(STD, c, 1) : x;
    }
  }
  return out;
}

export function unit(v: Float32Array): Float32Array {
  let s = 0;
  for (const x of v) s += x * x;
  const k = s ? 1 / Math.sqrt(s) : 0;
  return v.map((x) => x * k);
}

/** Empreinte tirée de la dernière couche de DINOv2 (jetons × 384) : CLS puis moyenne des morceaux d'image, norme 1. */
export function pooled(hidden: Float32Array, tokens: number): Float32Array {
  const out = new Float32Array(EMB_DIM);
  for (let d = 0; d < HIDDEN; d++) out[d] = v(hidden, d);
  for (let t = 1; t < tokens; t++) {
    const base = t * HIDDEN;
    for (let d = 0; d < HIDDEN; d++) out[HIDDEN + d] = v(out, HIDDEN + d) + v(hidden, base + d);
  }
  for (let d = 0; d < HIDDEN; d++) out[HIDDEN + d] = v(out, HIDDEN + d) / Math.max(1, tokens - 1);
  return unit(out);
}

export interface HeadBox { x: number; y: number; width: number; height: number; score: number }

function iou(a: HeadBox, b: HeadBox): number {
  const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const inter = ix * iy;
  return inter / (a.width * a.height + b.width * b.height - inter || 1);
}

/**
 * Sortie YOLO du détecteur ([5][n] : centre x, centre y, largeur, hauteur, score, dans l'image carrée de 640) en cadres
 * dans l'image d'origine (`scale` : rapport 640 / grand côté), après suppression des doublons.
 */
export function parseHeads(out: ArrayLike<number>, n: number, scale: number, threshold = HEAD_THRESHOLD, max = MAX_HEADS): HeadBox[] {
  const found: HeadBox[] = [];
  for (let i = 0; i < n; i++) {
    const score = v(out, 4 * n + i);
    if (score < threshold) continue;
    const cx = v(out, i), cy = v(out, n + i), w = v(out, 2 * n + i), h = v(out, 3 * n + i);
    found.push({ x: (cx - w / 2) / scale, y: (cy - h / 2) / scale, width: w / scale, height: h / scale, score });
  }
  found.sort((a, b) => b.score - a.score);
  const kept: HeadBox[] = [];
  for (const b of found) {
    if (kept.every((k) => iou(b, k) < 0.5)) kept.push(b);
    if (kept.length >= max) break;
  }
  return kept;
}

/** Carré autour d'une tête, un quart plus large (cheveux, oreilles, casque), rogné aux bords de l'image. */
export function headSquare(b: { x: number; y: number; width: number; height: number }, width: number, height: number, pad = 0.25) {
  const side = Math.max(b.width, b.height) * (1 + pad);
  const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
  const x = Math.max(0, cx - side / 2), y = Math.max(0, cy - side / 2);
  return { x, y, width: Math.min(width, cx + side / 2) - x, height: Math.min(height, cy + side / 2) - y };
}

function cosine(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += v(a, i) * v(b, i);
  return s;
}

export interface CharPrints { key: string; prints: Float32Array[] }
export interface CharScore { key: string; score: number }

/** Personnages du plus ressemblant au moins ressemblant : meilleur cosinus parmi leurs empreintes. */
export function rankChars(v: Float32Array, refs: CharPrints[]): CharScore[] {
  const out: CharScore[] = [];
  for (const r of refs) {
    let best = -1;
    for (const p of r.prints) best = Math.max(best, cosine(v, p));
    if (r.prints.length) out.push({ key: r.key, score: best });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Verdict pour une tête : personnage nommé (sûr ou probable) si sa marge et sa ressemblance suffisent. */
export function verdict(ranked: CharScore[]): { key: string | null; likely: boolean; margin: number } {
  const top = ranked[0];
  if (!top) return { key: null, likely: false, margin: 0 };
  const margin = top.score - (ranked[1] ? ranked[1].score : 0);
  if (top.score < MIN_SCORE || margin < MARGIN) return { key: null, likely: false, margin };
  return { key: top.key, likely: margin < SURE_MARGIN, margin };
}

/** Pourcentage montré : cosinus 0,45 → 0 %, 0,85 → 100 % (plage des réponses du banc). */
export function charLikeness(score: number): number {
  return Math.round(Math.max(0, Math.min(1, (score - 0.45) / 0.4)) * 100);
}
