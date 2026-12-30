import { markExplored, rankReco } from '../data/recoApi';

const MIN_ITEMS = 3;

export async function rankItems<T extends { key: string }>(items: T[]): Promise<T[]> {
  if (items.length < MIN_ITEMS) return items;
  const ranked = await rankReco(items.map((it) => it.key));
  if (!ranked || !ranked.length) return items;
  const byKey = new Map(items.map((it) => [it.key, it]));
  markExplored(ranked.filter((r) => r.explore).map((r) => r.item));
  return ranked.map((r) => byKey.get(r.item)).filter((it): it is T => it !== undefined);
}
