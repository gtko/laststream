/*
 * « Prévenir quand la VF sort » : épisodes attendus en version française et VF trouvées, par profil, sur cet appareil.
 * Module léger (démarrage : menu contextuel et calendrier) ; la vérification des sources est dans vfWatch.ts, chargé à la demande.
 */

export interface VfWatch {
  /** Clé de la série : `tv:1399`. */
  key: string;
  title: string;
  /** Affiche (chemin TMDB). */
  poster: string;
  /** Épisode attendu en VF. */
  season: number;
  episode: number;
  /** Vrai : après cet épisode, on attend le suivant (toute la série). */
  series: boolean;
  /** Langue du doublage attendu (`fr`, `en`, `es`, `de`, `it`) ; absente = `fr` (premières attentes). */
  lang?: string;
  addedAt: number;
  /** Dernière vérification des sources (ms). */
  checkedAt?: number;
  /** Dates prévues du doublage (recherche web), avec la source ; une estimation que la copie trouvée confirme. */
  predicted?: VfPrediction;
}

export interface VfPrediction {
  /** Moment de la question (ms) : reposée au plus une fois par semaine. */
  at: number;
  episodes: Array<{ season: number; episode: number; date: string; sure: boolean }>;
  platform: string;
  source: string;
}

export interface VfFound {
  key: string;
  title: string;
  poster: string;
  season: number;
  episode: number;
  /** Jour où la VF a été repérée (AAAA-MM-JJ, heure locale). */
  date: string;
  /** Étiquette de la copie trouvée (« VFF », « MULTI », « EN »…). */
  tag: string;
  /** Langue du doublage (absente = `fr`). */
  lang?: string;
}

/** Langues de doublage que les noms de copies permettent de reconnaître (parseur de @laststream/protocol). */
export const DUB_LANGS: readonly string[] = ['fr', 'en', 'es', 'de', 'it'];

const WATCH_KEY = 'laststream.vfwatch.';
const FOUND_KEY = 'laststream.vffound.';
/** VF trouvées gardées (les plus récentes) : de quoi remplir le calendrier des derniers mois. */
const FOUND_MAX = 200;
/** Épisodes attendus au plus : chaque attente coûte une recherche de sources toutes les 12 h. */
export const WATCH_MAX = 30;

type Store = Pick<Storage, 'getItem' | 'setItem'> | null | undefined;

const defaultStore = (): Store => {
  try { return globalThis.localStorage; } catch { return null; }
};

function read<T>(store: Store, key: string, ok: (x: unknown) => x is T): T[] {
  try {
    const raw = store?.getItem(key);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter(ok) : [];
  } catch {
    return [];
  }
}

function write(store: Store, key: string, value: unknown): void {
  try { store?.setItem(key, JSON.stringify(value)); } catch { /* stockage plein ou indisponible */ }
}

const isRec = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const posInt = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isWatch = (x: unknown): x is VfWatch => isRec(x) && typeof x.key === 'string' && /^tv:\d+$/.test(x.key) && posInt(x.season) && posInt(x.episode) && typeof x.title === 'string';
const isFound = (x: unknown): x is VfFound => isRec(x) && typeof x.key === 'string' && posInt(x.season) && posInt(x.episode) && typeof x.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.date);

export const vfWatches = (profile: string, store: Store = defaultStore()): VfWatch[] => read(store, WATCH_KEY + profile, isWatch);
export const vfFound = (profile: string, store: Store = defaultStore()): VfFound[] => read(store, FOUND_KEY + profile, isFound);

export const saveWatches = (profile: string, list: VfWatch[], store: Store = defaultStore()): void => write(store, WATCH_KEY + profile, list);
export const saveFound = (profile: string, list: VfFound[], store: Store = defaultStore()): void => write(store, FOUND_KEY + profile, list.slice(-FOUND_MAX));

/** Attente en cours pour cette série (une seule par série). */
export const watchOf = (profile: string, key: string, store: Store = defaultStore()): VfWatch | null => vfWatches(profile, store).find((w) => w.key === key) ?? null;

/** Ajoute (ou remplace) l'attente d'une série. Faux si la liste est pleine. */
export function addWatch(profile: string, w: Omit<VfWatch, 'addedAt'>, now: number, store: Store = defaultStore()): boolean {
  const rest = vfWatches(profile, store).filter((x) => x.key !== w.key);
  if (rest.length >= WATCH_MAX) return false;
  saveWatches(profile, [...rest, { ...w, addedAt: now }], store);
  return true;
}

export function removeWatch(profile: string, key: string, store: Store = defaultStore()): void {
  saveWatches(profile, vfWatches(profile, store).filter((w) => w.key !== key), store);
}

/** VF trouvées dans la période, en sorties d'épisode du calendrier (« S2 É8 · VF »). */
export function vfCalendarEvents(found: readonly VfFound[], from: string, to: string): Array<{ date: string; kind: 'episode'; key: string; title: string; poster: string; label: string; season: number; episode: number; epTitle: string }> {
  return found.filter((f) => f.date >= from && f.date <= to).map((f) => ({
    date: f.date, kind: 'episode', key: f.key, title: f.title, poster: f.poster,
    label: `S${f.season} É${f.episode} · ${f.tag}`, season: f.season, episode: f.episode, epTitle: '',
  }));
}

/** Ordre de diffusion de deux épisodes (saison puis épisode). */
const before = (a: { season: number; episode: number }, b: { season: number; episode: number }): boolean => a.season < b.season || (a.season === b.season && a.episode < b.episode);

/**
 * Dates prévues encore attendues (épisode attendu ou suivants d'une attente de série), dans la période : sorties d'épisode
 * « S2 É8 · VF prévue » du calendrier.
 */
export function vfPredictedEvents(watches: readonly VfWatch[], from: string, to: string, labelOf: (w: VfWatch, p: VfPrediction['episodes'][number]) => string): Array<{ date: string; kind: 'episode'; key: string; title: string; poster: string; label: string; season: number; episode: number; epTitle: string }> {
  return watches.flatMap((w) => (w.predicted?.episodes ?? [])
    .filter((p) => p.date >= from && p.date <= to && !before(p, w) && (w.series || (p.season === w.season && p.episode === w.episode)))
    .map((p) => ({
      date: p.date, kind: 'episode' as const, key: w.key, title: w.title, poster: w.poster,
      label: labelOf(w, p), season: p.season, episode: p.episode, epTitle: '',
    })));
}
