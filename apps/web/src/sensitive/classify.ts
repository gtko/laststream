/*
 * Floutage des scènes sensibles (LAST-1736) : calculs purs, sans ONNX ni DOM (testés seuls).
 *
 * Modèle : encodeur d'image de TinyCLIP-ViT-40M-32 (Microsoft, licence MIT), quantifié en int8. Il transforme l'image en un
 * vecteur de 512 nombres ; une « tête » par catégorie (régression logistique, entraînée sur des images de films étiquetées à
 * la main, voir heads.json) en tire une probabilité. Banc et choix : LAST-1736.
 */
import type { SensitiveCategory } from '../data/sensitivePrefs';

/** Côté de l'image donnée au modèle : l'image entière est réduite à 224 × 224, sans recadrage (rien ne sort du cadre). */
export const INPUT_SIZE = 224;
const MEAN = [0.48145466, 0.4578275, 0.40821073];
const STD = [0.26862954, 0.26130258, 0.27577711];

/** Pixels RGBA 224 × 224 → tenseur [1, 3, 224, 224] normalisé comme CLIP. */
export function toTensor(rgba: Uint8ClampedArray | Uint8Array): Float32Array {
  const n = INPUT_SIZE * INPUT_SIZE;
  if (rgba.length < n * 4) throw new Error('sensitive_bad_frame');
  const out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) out[c * n + i] = ((rgba[i * 4 + c] ?? 0) / 255 - (MEAN[c] ?? 0)) / (STD[c] ?? 1);
  }
  return out;
}

interface Head { w: number[]; b: number; threshold: number }
export type Heads = Record<SensitiveCategory, Head>;
export type Scores = Record<SensitiveCategory, number>;

/** Probabilité de chaque catégorie pour un vecteur d'image (normalisé ici, comme à l'entraînement). */
export function scoreEmbedding(emb: ArrayLike<number>, heads: Heads): Scores {
  let norm = 0;
  for (let i = 0; i < emb.length; i++) norm += (emb[i] ?? 0) ** 2;
  norm = Math.sqrt(norm) || 1;
  const out = {} as Scores;
  for (const cat of Object.keys(heads) as SensitiveCategory[]) {
    const h = heads[cat];
    let z = h.b;
    h.w.forEach((w, i) => { z += w * ((emb[i] ?? 0) / norm); });
    out[cat] = 1 / (1 + Math.exp(-z));
  }
  return out;
}

/** Catégories choisies par le profil qui dépassent leur seuil sur cette image. */
export function flagged(scores: Scores, heads: Heads, wanted: readonly SensitiveCategory[]): SensitiveCategory[] {
  return wanted.filter((c) => heads[c] && scores[c] >= heads[c].threshold);
}
