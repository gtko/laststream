export type Spot = { top: number; bottom: number };

export function pickRow(spots: readonly Spot[], height: number, ahead: number): { index: number; seen: boolean } | null {
  const seen = spots.findIndex((s) => s.bottom >= 0 && s.top < height);
  if (seen >= 0) return { index: seen, seen: true };
  const below = spots.findIndex((s) => s.top >= height);
  if (below >= 0 && (spots[below] as Spot).top < height + ahead) return { index: below, seen: false };
  const above = (below < 0 ? spots.length : below) - 1;
  return above >= 0 ? { index: above, seen: false } : null;
}
