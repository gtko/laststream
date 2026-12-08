/* Lecture sûre des octets et tables des conteneurs (MP4, Matroska). Pur. */

/** Valeur `a[i]`, ou `fallback` (0 par défaut) hors du tableau : un fichier tronqué lit des zéros au lieu de NaN. */
export const val = (a: ArrayLike<number>, i: number, fallback = 0): number => a[i] ?? fallback;
