/* Sources de chaînes déjà incluses (Pluto TV, Samsung TV Plus, listes GitHub Free-TV et iptv-org) : on peut les retirer
 * de l'onglet TV depuis Réglages > Sources. Choix propre à l'appareil (stockage local), aucune donnée envoyée. */

export type FastSource = 'pluto' | 'samsung' | 'freetv' | 'iptvorg';
export const FAST_SOURCES: readonly FastSource[] = ['pluto', 'samsung', 'freetv', 'iptvorg'];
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

/** Montre (`on`) ou masque une source de chaînes. */
export function setTvSourceShown(id: FastSource, on: boolean): void {
  const set = hiddenTvSources();
  if (on) set.delete(id); else set.add(id);
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify([...set])); } catch { /* stockage indisponible : réglage perdu au rechargement */ }
}

interface Alt { source?: string; url?: string; direct?: boolean }
interface SourcedChannel { source?: string; url?: string; alternatives?: readonly Alt[] }

const isHidden = (hidden: ReadonlySet<string>, source: unknown): boolean => typeof source === 'string' && hidden.has(source);

/**
 * Chaîne sans les flux des sources masquées. Une chaîne vue dans plusieurs listes reste si une autre source la fournit :
 * son premier flux restant devient le flux principal. Renvoie null s'il ne reste aucun flux.
 */
function withoutHiddenStreams<T extends SourcedChannel>(c: T, hidden: ReadonlySet<string>): T | null {
  const alts = Array.isArray(c.alternatives) ? c.alternatives : [];
  const keptAlts = alts.filter((a) => !isHidden(hidden, a?.source));
  if (!isHidden(hidden, c.source)) return keptAlts.length === alts.length ? c : { ...c, alternatives: keptAlts };
  const [next, ...rest] = keptAlts;
  if (!next?.url || typeof next.source !== 'string') return null;
  const promoted = { ...c, ...next, direct: next.direct, alternatives: rest } as T & { fast?: boolean; flaky?: boolean; reliability?: string };
  if ('fast' in c) promoted.fast = next.source === 'pluto' || next.source === 'samsung';
  if ('reliability' in next && 'flaky' in c) promoted.flaky = promoted.reliability === 'low';
  return promoted;
}

/** Liste sans les chaînes (ni les flux) des sources masquées. */
export function withoutHiddenSources<T extends SourcedChannel>(list: readonly T[], hidden: ReadonlySet<string> = hiddenTvSources()): T[] {
  if (!hidden.size) return [...list];
  const out: T[] = [];
  list.forEach((c) => { const kept = withoutHiddenStreams(c, hidden); if (kept) out.push(kept); });
  return out;
}
