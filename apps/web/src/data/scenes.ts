/*
 * Espace « Scènes cultes » (LAST-1728) : tirage des 10 scènes du jour, mémoire des scènes vues, fenêtre de lecture d'une
 * scène, et résolution réseau (fiche TMDB par l'identifiant IMDb, moment exact de la réplique par /lt/quote, extraits
 * officiels TMDB). Tout est gratuit à l'usage : TMDB et les sous-titres passent par le serveur Laststream et son cache.
 */
import { postLt, tmdb } from './lt';
import { SCENES, type SceneDef, type SceneMood } from './scenesCatalog';

export { SCENES };
export type { SceneDef, SceneMood };

/** Nombre de scènes du carrousel du jour. */
export const DAILY_COUNT = 10;
/** Une scène vue ne revient pas dans les 10 du jour pendant ce délai. */
export const SEEN_TTL_MS = 30 * 24 * 3600e3;
const SEEN_KEY = 'laststream.scenes.seen';
const DEFAULT_BEFORE = 25;
const DEFAULT_AFTER = 35;
const QUOTE_TIMEOUT_MS = 45_000;

// ---------- Textes ----------

/** Réplique affichée dans la langue de l'interface : traduction française, anglaise, sinon la réplique originale. */
export function sceneLine(def: SceneDef, locale: string): string {
  if (locale.startsWith('fr')) return def.fr ?? def.q;
  return def.en ?? def.q;
}

// ---------- Tirage du jour ----------

/** Jour local AAAA-MM-JJ : la clé du tirage (il change à minuit pour l'utilisateur). */
export function dayKey(now: number): string {
  const d = new Date(now);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Mélange déterministe (mulberry32) : même graine, même ordre. */
export function seededShuffle<T>(list: readonly T[], seed: string): T[] {
  let a = hashSeed(seed);
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const tmp = out[i] as T;
    out[i] = out[j] as T;
    out[j] = tmp;
  }
  return out;
}

/**
 * Les 10 scènes du jour : tirage stable sur la journée (graine = jour + profil), sans révélation (spoiler), en écartant
 * d'abord les scènes vues depuis moins de 30 jours ; s'il en manque, les moins récemment vues complètent. Les humeurs
 * alternent : on évite deux scènes d'affilée qui partagent leur première humeur quand c'est possible.
 */
export function dailyPick(scenes: readonly SceneDef[], seed: string, seen: Readonly<Record<string, number>>, n = DAILY_COUNT): SceneDef[] {
  const pool = seededShuffle(scenes.filter((s) => !s.spoiler), seed);
  const fresh = pool.filter((s) => seen[s.id] === undefined);
  const old = pool.filter((s) => seen[s.id] !== undefined).sort((a, b) => (seen[a.id] ?? 0) - (seen[b.id] ?? 0));
  return spreadMoods(fresh.concat(old).slice(0, n));
}

function spreadMoods(list: SceneDef[]): SceneDef[] {
  const rest = list.slice();
  const out: SceneDef[] = [];
  while (rest.length) {
    // L'humeur la plus représentée parmi celles qui restent passe d'abord (sinon elle finirait en paquet), hors la précédente.
    const prev = out[out.length - 1]?.moods[0] ?? null;
    const count = new Map<string, number>();
    for (const s of rest) count.set(s.moods[0] ?? '', (count.get(s.moods[0] ?? '') ?? 0) + 1);
    let best = -1;
    rest.forEach((s, i) => {
      const m = s.moods[0] ?? '';
      if (m === prev) return;
      const cur = rest[best];
      if (best < 0 || (count.get(m) ?? 0) > (count.get(cur?.moods[0] ?? '') ?? 0)) best = i;
    });
    out.push(...rest.splice(best < 0 ? 0 : best, 1));
  }
  return out;
}

/** Scènes d'une humeur, dans un ordre stable sur la journée. */
export function scenesOfMood(scenes: readonly SceneDef[], mood: SceneMood, seed: string): SceneDef[] {
  return seededShuffle(scenes.filter((s) => s.moods.includes(mood)), seed + ':' + mood);
}

// ---------- Scènes vues ----------

function store(): Storage | null {
  try { return globalThis.localStorage; } catch { return null; }
}

/** Scènes vues (identifiant → date), celles de plus de 30 jours retirées. */
export function seenScenes(now: number): Record<string, number> {
  const out: Record<string, number> = {};
  try {
    const raw: unknown = JSON.parse(store()?.getItem(SEEN_KEY) || '{}');
    if (raw && typeof raw === 'object') {
      for (const [id, at] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof at === 'number' && Number.isFinite(at) && now - at < SEEN_TTL_MS) out[id] = at;
      }
    }
  } catch { /* mémoire illisible : rien de vu */ }
  return out;
}

export function markSceneSeen(id: string, now: number): void {
  const seen = seenScenes(now);
  seen[id] = now;
  try { store()?.setItem(SEEN_KEY, JSON.stringify(seen)); } catch { /* stockage plein ou refusé : tant pis */ }
}

// ---------- Fenêtre de lecture ----------

/** Début et fin de la scène autour du moment `at` de la réplique (secondes). */
export function sceneWindow(def: Pick<SceneDef, 'before' | 'after'>, at: number): { start: number; stop: number } {
  const start = Math.max(0, Math.round(at - (def.before ?? DEFAULT_BEFORE)));
  return { start, stop: Math.round(at + (def.after ?? DEFAULT_AFTER)) };
}

// ---------- Résolution ----------

export interface SceneFilm {
  def: SceneDef;
  tmdbId: number;
  title: string;
  year: string;
  backdropPath: string;
  posterPath: string;
  overview: string;
}

interface FindResult { id?: unknown; title?: unknown; release_date?: unknown; backdrop_path?: unknown; poster_path?: unknown; overview?: unknown }

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Film TMDB d'une scène à partir d'une fiche, ou null si ce n'est pas le film attendu (année à ±1 an). */
function filmOfHit(def: SceneDef, hit: FindResult | undefined): SceneFilm | null {
  if (!hit || typeof hit.id !== 'number') return null;
  const year = str(hit.release_date).slice(0, 4);
  if (!year || Math.abs(Number(year) - def.year) > 1) return null;
  return { def, tmdbId: hit.id, title: str(hit.title), year, backdropPath: str(hit.backdrop_path), posterPath: str(hit.poster_path), overview: str(hit.overview) };
}

/** Film TMDB d'une scène (réponse `find` par l'identifiant IMDb), ou null si l'identifiant ne mène pas au film attendu. */
export function filmOf(def: SceneDef, json: unknown): SceneFilm | null {
  const list = json && typeof json === 'object' ? (json as { movie_results?: unknown }).movie_results : null;
  return filmOfHit(def, Array.isArray(list) ? (list[0] as FindResult | undefined) : undefined);
}

/** Film TMDB d'une scène dans une réponse `search/movie` : le premier résultat de la bonne année (±1 an). */
export function filmOfSearch(def: SceneDef, json: unknown): SceneFilm | null {
  const list = json && typeof json === 'object' ? (json as { results?: unknown }).results : null;
  if (!Array.isArray(list)) return null;
  for (const hit of (list as FindResult[]).slice(0, 5)) {
    const f = filmOfHit(def, hit);
    if (f) return f;
  }
  return null;
}

const films = new Map<string, Promise<SceneFilm | null>>();

/**
 * Fiche TMDB d'une scène (cache de session ; un échec réseau est oublié pour réessayer plus tard). Par l'identifiant
 * IMDb d'abord ; s'il ne mène pas au film attendu, par le titre original et l'année (`t`).
 */
export function resolveScene(def: SceneDef): Promise<SceneFilm | null> {
  let p = films.get(def.id);
  if (!p) {
    p = tmdb('find/' + def.imdb, { external_source: 'imdb_id' }).then((json) => filmOf(def, json)).then((f) =>
      f || !def.t ? f : tmdb('search/movie', { query: def.t, primary_release_year: String(def.year) }).then((json) => filmOfSearch(def, json)));
    p.catch(() => films.delete(def.id));
    films.set(def.id, p);
  }
  return p;
}

const moments = new Map<string, Promise<number | null>>();

/** Réplique et langue des sous-titres où la chercher : l'originale d'abord, puis sa traduction (un film peut n'avoir des
 * sous-titres en ligne que dans une langue, ex. Shrek : aucun en anglais, plusieurs en français). */
export function sceneQueries(def: Pick<SceneDef, 'q' | 'fr' | 'en'>): Array<{ query: string; language: string }> {
  const out = [{ query: def.q, language: def.en ? 'fr-FR' : 'en-US' }];
  if (def.fr) out.push({ query: def.fr, language: 'fr-FR' });
  else if (def.en) out.push({ query: def.en, language: 'en-US' });
  return out;
}

/** Secondes de la scène avant et après la réplique. */
export function sceneSpan(def: Pick<SceneDef, 'before' | 'after'>): { before: number; after: number } {
  return { before: def.before ?? DEFAULT_BEFORE, after: def.after ?? DEFAULT_AFTER };
}

/**
 * Moment de la réplique dans le film (secondes), retrouvé dans ses sous-titres par le serveur (/lt/quote, cache partagé
 * 30 jours), ou null. Réplique originale dans sa langue d'abord, puis sa traduction : les réponses restent partagées par tous.
 * Null : la fenêtre cherche alors la réplique dans la copie disponible (ui/scenePreview.ts).
 */
export function locateScene(film: SceneFilm): Promise<number | null> {
  let p = moments.get(film.def.id);
  if (!p) {
    const ask = (q: { query: string; language: string }): Promise<number | null> =>
      postLt<{ at?: unknown; item?: { id?: unknown } }>('quote', { ...q, candidates: [{ id: film.tmdbId, type: 'movie' }] }, { timeoutMs: QUOTE_TIMEOUT_MS })
        .then((r) => (r && r.item && r.item.id === film.tmdbId && typeof r.at === 'number' && Number.isFinite(r.at) ? r.at : null));
    p = sceneQueries(film.def).reduce<Promise<number | null>>((prev, q) => prev.then((at) => (at !== null ? at : ask(q))), Promise.resolve(null));
    p.catch(() => moments.delete(film.def.id));
    moments.set(film.def.id, p);
  }
  return p;
}

interface TmdbVideoLite { key?: unknown; site?: unknown; type?: unknown; official?: unknown }

/** Clés YouTube des extraits officiels (type « Clip ») d'une réponse TMDB `videos`. */
export function clipKeys(json: unknown): string[] {
  const list = json && typeof json === 'object' ? (json as { results?: unknown }).results : null;
  if (!Array.isArray(list)) return [];
  return (list as TmdbVideoLite[])
    .filter((v) => v.site === 'YouTube' && v.type === 'Clip' && typeof v.key === 'string' && /^[\w-]{11}$/.test(v.key))
    .sort((a, b) => Number(b.official === true) - Number(a.official === true))
    .map((v) => v.key as string);
}

/** Extraits officiels du film (secours quand il n'est dans aucune source) ; vide en cas d'échec. */
export function officialClips(film: SceneFilm, lang: string): Promise<string[]> {
  return tmdb('movie/' + film.tmdbId + '/videos', { include_video_language: lang + ',en,null' }).then(clipKeys).catch(() => []);
}

/** Pour les tests : vide les caches de session. */
export function resetSceneCaches(): void {
  films.clear();
  moments.clear();
}
