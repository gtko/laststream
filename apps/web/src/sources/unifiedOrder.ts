export type OrderKey = string;

export const mediaKey = (id: string): OrderKey => `m:${id}`;
export const addonKey = (key: string): OrderKey => `a:${key}`;
export const isMediaKey = (k: OrderKey): boolean => k.startsWith('m:');
export const keyId = (k: OrderKey): string => k.slice(2);

export function mergeOrder(saved: readonly OrderKey[], media: readonly string[], addons: readonly string[]): OrderKey[] {
  const live = new Set([...media.map(mediaKey), ...addons.map(addonKey)]);
  const seen = new Set<OrderKey>();
  const slots: OrderKey[] = [];
  for (const k of saved) {
    if (!live.has(k) || seen.has(k)) continue;
    seen.add(k);
    slots.push(k);
  }
  const lastMedia = slots.reduce((at, k, i) => (isMediaKey(k) ? i : at), -1);
  const newMedia = media.map(mediaKey).filter((k) => !seen.has(k));
  slots.splice(lastMedia + 1, 0, ...newMedia);
  slots.push(...addons.map(addonKey).filter((k) => !seen.has(k)));
  const queue = { m: media.map(mediaKey), a: addons.map(addonKey) };
  return slots.map((k) => (isMediaKey(k) ? queue.m.shift() : queue.a.shift()) as OrderKey);
}

export function moveKey(order: readonly OrderKey[], key: OrderKey, to: number): OrderKey[] {
  const from = order.indexOf(key);
  const dest = Math.max(0, Math.min(order.length - 1, to));
  if (from < 0 || from === dest) return [...order];
  const next = order.filter((k) => k !== key);
  next.splice(dest, 0, key);
  return next;
}

export interface SplitOrder {
  media: string[];
  addons: string[];
  after: string[];
}

export function splitOrder(order: readonly OrderKey[]): SplitOrder {
  const out: SplitOrder = { media: [], addons: [], after: [] };
  for (const k of order) {
    if (!isMediaKey(k)) { out.addons.push(keyId(k)); continue; }
    out.media.push(keyId(k));
    if (out.addons.length) out.after.push(keyId(k));
  }
  return out;
}

export function parseOrder(raw: string | null | undefined): OrderKey[] {
  try {
    const v: unknown = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && /^[ma]:./.test(x)) : [];
  } catch {
    return [];
  }
}
