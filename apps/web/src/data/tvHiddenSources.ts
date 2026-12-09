/* Chaînes gratuites incluses (Pluto TV, Samsung TV Plus) : on peut les retirer de l'onglet TV depuis Réglages > Sources.
 * Choix propre à l'appareil (stockage local), aucune donnée envoyée. */

export type FastSource = 'pluto' | 'samsung';
export const FAST_SOURCES: readonly FastSource[] = ['pluto', 'samsung'];
const KEY = 'laststream.tvHiddenSources';

/** Sources masquées (identifiants `source` des chaînes du catalogue). */
export function hiddenTvSources(): Set<string> {
  try {
    const v: unknown = JSON.parse(globalThis.localStorage?.getItem(KEY) || '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is FastSource => FAST_SOURCES.includes(x as FastSource)) : []);
  } catch {
    return new Set();
  }
}

/** Montre (`on`) ou masque une source de chaînes gratuites. */
export function setTvSourceShown(id: FastSource, on: boolean): void {
  const set = hiddenTvSources();
  if (on) set.delete(id); else set.add(id);
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify([...set])); } catch { /* stockage indisponible : réglage perdu au rechargement */ }
}

/** Liste sans les chaînes des sources masquées. */
export function withoutHiddenSources<T extends { source?: string }>(list: readonly T[], hidden: ReadonlySet<string> = hiddenTvSources()): T[] {
  return hidden.size ? list.filter((c) => !hidden.has(String(c.source))) : [...list];
}
