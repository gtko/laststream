/* Lecture sûre des tableaux numériques du calcul audio. Pur. */

/** Valeur `a[i]`, ou `fallback` (0 par défaut) hors du tableau : les boucles de calcul restent dans les bornes. */
export const val = (a: ArrayLike<number>, i: number, fallback = 0): number => a[i] ?? fallback;
