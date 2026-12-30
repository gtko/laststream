export const val = (a: ArrayLike<number>, i: number, fallback = 0): number => a[i] ?? fallback;

export const pointAt = (points: readonly { x: number; y: number }[], i: number): { x: number; y: number } => points[i] ?? { x: 0, y: 0 };
