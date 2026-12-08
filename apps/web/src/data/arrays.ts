/* Petites opérations sur les tableaux, sûres quand un indice tombe hors du tableau. Pures. */

/** Valeur de la case `i`, 0 si elle n'existe pas. */
export function countAt(counts: readonly number[], i: number): number {
  return counts[i] ?? 0;
}

/** Ajoute `value` à la case `i` (créée à 0 si besoin). */
export function addAt(counts: number[], i: number, value: number): void {
  counts[i] = (counts[i] ?? 0) + value;
}

/** Échange les cases `i` et `j` (sans effet si l'une manque). */
export function swap<T>(items: T[], i: number, j: number): void {
  const a = items[i];
  const b = items[j];
  if (a === undefined || b === undefined) return;
  items[i] = b;
  items[j] = a;
}

/** Dernier élément, ou undefined si le tableau est vide. */
export const lastOf = <T>(items: readonly T[]): T | undefined => items[items.length - 1];
