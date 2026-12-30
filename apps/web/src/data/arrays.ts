export function countAt(counts: readonly number[], i: number): number {
  return counts[i] ?? 0;
}

export function addAt(counts: number[], i: number, value: number): void {
  counts[i] = (counts[i] ?? 0) + value;
}

export function swap<T>(items: T[], i: number, j: number): void {
  const a = items[i];
  const b = items[j];
  if (a === undefined || b === undefined) return;
  items[i] = b;
  items[j] = a;
}

export const lastOf = <T>(items: readonly T[]): T | undefined => items[items.length - 1];
