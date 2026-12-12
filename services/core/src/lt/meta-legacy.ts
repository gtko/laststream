import { isRecord } from '../sources/http.js';
import type { MetaBlobStore } from './meta.js';
import type { MdbRatings } from './providers.js';

/** Notes d'une ancienne fiche (schéma 1, clé `meta/<type>/<id>.json`), lues sans jamais rien y écrire. Absente ou illisible : undefined. */
export async function legacyRatings(blobs: MetaBlobStore, key: string): Promise<MdbRatings | undefined> {
  try {
    const blob = await blobs.get(key);
    if (blob === undefined) return undefined;
    const parsed: unknown = JSON.parse(blob.body);
    if (!isRecord(parsed) || parsed.v !== 1 || !isRecord(parsed.ratings)) return undefined;
    return parsed.ratings as unknown as MdbRatings;
  } catch {
    return undefined;
  }
}
