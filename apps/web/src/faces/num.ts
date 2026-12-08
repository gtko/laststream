/* Lecture sûre des tableaux numériques du calcul d'images et d'empreintes. Pur. */

/** Valeur `a[i]`, ou `fallback` (0 par défaut) hors du tableau : les boucles de calcul restent dans les bornes. */
export const val = (a: ArrayLike<number>, i: number, fallback = 0): number => a[i] ?? fallback;

/** Point `points[i]`, ou l'origine hors du tableau. */
export const pointAt = (points: readonly { x: number; y: number }[], i: number): { x: number; y: number } => points[i] ?? { x: 0, y: 0 };
