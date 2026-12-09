/* Ordre unique des sources (Réglages > Sources) : la médiathèque (serveurs de médias, sur l'appareil) et les extensions
 * Stremio (configuration du compte) dans une seule liste que l'on range en glissant les lignes.
 *
 * Chaque côté garde sa propre vérité : l'ordre des serveurs vit dans le stockage de l'appareil, celui des extensions dans la
 * configuration du compte (synchronisée entre appareils). Cette liste ne fait que dire où chaque élément s'intercale :
 * les places occupées par des serveurs sont remplies dans l'ordre des serveurs, celles des extensions dans l'ordre des
 * extensions. Un serveur rangé sous une extension ne passe plus en tête : ses fichiers viennent après ceux des extensions. */

/** Clé d'une ligne : `m:<id du serveur>` ou `a:<clé de l'extension>`. */
export type OrderKey = string;

export const mediaKey = (id: string): OrderKey => `m:${id}`;
export const addonKey = (key: string): OrderKey => `a:${key}`;
export const isMediaKey = (k: OrderKey): boolean => k.startsWith('m:');
export const keyId = (k: OrderKey): string => k.slice(2);

/**
 * Liste unique à partir de l'ordre enregistré et des deux listes à jour. Les éléments disparus sont oubliés ; un nouveau
 * serveur se place juste après le dernier serveur (en tête s'il n'y en a pas), une nouvelle extension tout en bas.
 */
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
  // Chaque côté remplit ses places dans son propre ordre.
  const queue = { m: media.map(mediaKey), a: addons.map(addonKey) };
  return slots.map((k) => (isMediaKey(k) ? queue.m.shift() : queue.a.shift()) as OrderKey);
}

/** Déplace `key` à l'index `to` (borné). Renvoie la même liste si rien ne change. */
export function moveKey(order: readonly OrderKey[], key: OrderKey, to: number): OrderKey[] {
  const from = order.indexOf(key);
  const dest = Math.max(0, Math.min(order.length - 1, to));
  if (from < 0 || from === dest) return [...order];
  const next = order.filter((k) => k !== key);
  next.splice(dest, 0, key);
  return next;
}

export interface SplitOrder {
  /** Identifiants des serveurs, dans l'ordre de la liste. */
  media: string[];
  /** Clés des extensions, dans l'ordre de la liste. */
  addons: string[];
  /** Serveurs rangés sous au moins une extension : leurs fichiers passent après ceux des extensions. */
  after: string[];
}

/** Ce que la liste unique impose à chaque côté. */
export function splitOrder(order: readonly OrderKey[]): SplitOrder {
  const out: SplitOrder = { media: [], addons: [], after: [] };
  for (const k of order) {
    if (!isMediaKey(k)) { out.addons.push(keyId(k)); continue; }
    out.media.push(keyId(k));
    if (out.addons.length) out.after.push(keyId(k));
  }
  return out;
}

/** Relit un ordre enregistré (JSON) : liste de chaînes, sinon vide. */
export function parseOrder(raw: string | null | undefined): OrderKey[] {
  try {
    const v: unknown = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && /^[ma]:./.test(x)) : [];
  } catch {
    return [];
  }
}
