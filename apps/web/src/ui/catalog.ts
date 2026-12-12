/* Port du prototype (voir tools/port-prototype.mjs). */
import { hasProviders, movieAvailability, releasedByDate } from '../data/released';
import { dayDiff, todayStr } from './dates';
import { completeVideos, includeVideoLanguages, pickTrailers, trailerLang } from '../data/trailers';
import { isTrailerFailed } from '../data/trailerHealth';
import { api, tmdb } from '../data/lt';
import { getOriginalTitles, getRegion, getVideoLang } from '../data/prefs';
import { displayTitle, IMAGE_LANGS, logoRank, showsOriginal, type TitleContext } from '../data/titles';
import { EMPTY_DETAIL, GENRE_FR, IMG } from './constants';
import { fetchProviders } from './providers';
import { state } from './state.js';
import { fmtMin, fmtNum } from './util';
import { t as tr, intlLocale } from '../i18n';
import type { Json } from '../data/lt';

/** Titre vu par le catalogue : clé, type et identifiant TMDB suffisent pour charger le détail. */
type ItemRef = { key: string; type: string; id: unknown; name?: string };
type TmdbLogo = { iso_639_1?: string | null; file_path: string; vote_average?: number };

export const detailPromises = new Map();
export const detailOf = (it: { key: string }) => state.details.get(it.key) || EMPTY_DETAIL;
export function toItem(raw: Json, forcedType?: string) {
  const type = (raw.media_type || forcedType || (raw.title !== undefined ? 'movie' : 'tv')) === 'tv' ? 'tv' : 'movie';
  return {
    key: type + ':' + raw.id,
    id: raw.id,
    type,
    name: displayTitle(raw, titleContext()) || tr('Sans titre'),
    poster: IMG('w342', raw.poster_path),
    posterPath: raw.poster_path || '',
    backdropPath: raw.backdrop_path || '',
    backdrop: IMG('w780', raw.backdrop_path),
    overview: raw.overview || '',
    year: String(raw.release_date || raw.first_air_date || '').slice(0, 4),
    date: String(raw.release_date || raw.first_air_date || ''),
    genre: (raw.genre_ids || []).map((g: number) => (GENRE_FR as Record<number, string>)[g]).filter(Boolean)[0] || '',
    vote: fmtNum(raw.vote_average, 1),
    genreIds: raw.genre_ids || [],
    originalLanguage: raw.original_language || '',
    originCountry: raw.origin_country || [],
    votes: typeof raw.vote_count === 'number' ? raw.vote_count : undefined,
    reason: raw.reason_fr || '',
  };
}

export function register(it: { key: string }) {
  if (!state.byKey.has(it.key)) state.byKey.set(it.key, it);
  return state.byKey.get(it.key);
}

export function listOf(json: Json, forcedType?: string) {
  if (!json || !Array.isArray(json.results)) return null;
  return json.results.filter((r: Json) => r.media_type !== 'person').map((r: Json) => toItem(r, forcedType));
}

/** Langue, pays et réglage « titres originaux » du profil, pour choisir le titre et le logo (data/titles.ts). */
export function titleContext(): TitleContext {
  const vl = getVideoLang();
  return { lang: vl.lang, region: vl.country, preferOriginal: getOriginalTitles() };
}

/**
 * Logo qui montre le titre affiché : langue d'origine pour un titre original, langue du profil pour un titre traduit.
 * Aucun logo ne convient : chaîne vide, le titre s'affiche en texte.
 */
export function pickLogo(logos: readonly TmdbLogo[] | null | undefined, size: string, origLang: string | undefined, original: boolean) {
  if (!logos || !logos.length) return '';
  const lang = getVideoLang().lang;
  const ranked = logos
    .map((l) => ({ l, r: logoRank(l.iso_639_1, origLang, original, lang) }))
    .filter((x): x is { l: TmdbLogo; r: number } => x.r !== null);
  if (!ranked.length) return '';
  const png = ranked.filter((x) => !/\.svg$/i.test(x.l.file_path));
  const pool = (png.length ? png : ranked).sort((a, b) => a.r - b.r || (b.l.vote_average || 0) - (a.l.vote_average || 0));
  return IMG(size, pool[0]!.l.file_path);
}

/** Titre du pays du profil et logo assorti, d'après un détail TMDB demandé avec `images,translations`. */
export function titleAndLogo(raw: Json, size: string): { name: string; logo: string } {
  const name = displayTitle(raw, titleContext());
  return { name, logo: pickLogo(raw.images && raw.images.logos, size, raw.original_language, showsOriginal(raw, name)) };
}

/** Champs « bande-annonce » d'un détail : clé YouTube, et vrai si elle n'est pas doublée dans la langue choisie (VO). */
export function trailerFields(videos: unknown) {
  // Candidates ordonnées, hors vidéos en échec sur cet appareil (voir trailerFallback.js).
  const trailers = pickTrailers(videos as Parameters<typeof pickTrailers>[0], trailerLang(), 8).filter((t) => !isTrailerFailed(t.key)).slice(0, 5);
  const first = trailers[0];
  return { trailer: first ? first.key : '', trailerVO: first ? first.vo : false, trailers };
}

export function certification(raw: Json, type: string) {
  if (type === 'movie') {
    const r = ((raw.release_dates && raw.release_dates.results) || []).find((x: Json) => x.iso_3166_1 === getRegion().code);
    if (!r) return '';
    return (r.release_dates || []).map((d: Json) => d.certification).find(Boolean) || '';
  }
  const r = ((raw.content_ratings && raw.content_ratings.results) || []).find((x: Json) => x.iso_3166_1 === getRegion().code);
  return r ? r.rating || '' : '';
}
export const certLabel = (c: string | null | undefined) => (!c ? '' : /^(U|TP|0)$/i.test(c) ? tr('Tous publics') : /^\d+$/.test(c) ? '-' + c : c);

// Détail léger d'un titre de l'accueil : TMDB (fr-FR, repli en-US pour le synopsis) + notes MDBList.
/** « Nouvel épisode le 24 oct. » ou « S3 disponible » pour la mise en avant d'une série. */
/** Disponibilité d'un film d'après un détail TMDB contenant release_dates et watch/providers. */
export function availOf(raw: Json) {
  return movieAvailability(raw.release_dates && raw.release_dates.results, getRegion().code, raw.release_date, todayStr(),
    hasProviders(raw['watch/providers'], getRegion().code));
}

export function seriesNote(raw: Json) {
  const next = raw.next_episode_to_air;
  const short = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString(intlLocale(), { day: 'numeric', month: 'short' });
  if (next && next.air_date) {
    const d = dayDiff(next.air_date);
    if (d >= 0 && d <= 45) return tr('Nouvel épisode le {air_date}', { air_date: short(next.air_date) });
  }
  const aired = (raw.seasons || []).filter((s: Json) => s.season_number > 1 && s.air_date && dayDiff(s.air_date) <= 0).sort((a: Json, b: Json) => b.season_number - a.season_number)[0];
  return aired && dayDiff(aired.air_date) >= -120 ? tr('S{season_number} disponible', { season_number: aired.season_number }) : '';
}

// Notes MDBList : à part du détail TMDB, car chaque appel compte dans le quota quotidien partagé.
const ratingsPending = new Map<string, Promise<Json>>(); // clé -> requête MDBList en cours (partagée entre appelants)
const ratingsDone = new Map<string, { notes: Json; until: number }>(); // clé -> { notes, until } : notes gardées jusqu'à `until` (ms)

/** Sans échéance du serveur : notes gardées une heure, comme la durée la plus courte du cache serveur. */
const RATINGS_DEFAULT_MS = 3600e3;
/** Après un échec réseau ou amont : pas de nouvel essai pendant 10 minutes. */
const RATINGS_FAILED_MS = 10 * 60e3;

/** Délai avant un nouvel essai après « unavailable » : `retryAfter` en secondes (une heure à défaut). */
function retryMs(retryAfter: unknown) {
  const s = Number(retryAfter);
  return (Number.isFinite(s) && s > 0 ? s : 3600) * 1000;
}

/** Échéance annoncée par le serveur (`expiresAt`, ms epoch), sinon une heure. */
function untilOf(expiresAt: unknown) {
  const at = Number(expiresAt);
  return Number.isFinite(at) && at > Date.now() ? at : Date.now() + RATINGS_DEFAULT_MS;
}

/**
 * Amorce le cache des notes avec celles de la fiche serveur (même source et même échéance que la route MDBList, voir
 * services/core lt/meta.ts) : la fiche n'a pas à les redemander. Ignoré si des notes valides sont déjà en cache (elles
 * restent celles affichées partout) ou si les notes de la fiche sont périmées (`dueAt` passé).
 */
export function seedRatings(key: string, notes: Json, dueAt: unknown) {
  const at = Number(dueAt);
  const hit = ratingsDone.get(key);
  if ((hit && Date.now() < hit.until) || ratingsPending.has(key)) return;
  if (!notes || typeof notes !== 'object' || !Number.isFinite(at) || at <= Date.now()) return;
  ratingsDone.set(key, { notes, until: at });
}

/**
 * Notes MDBList d'un titre : un seul cache pour toute l'app (fiche, bandeau d'accueil, carte survolée, aperçu TV), pour
 * que la note affichée soit partout la même. Une seule requête à la fois, gardée jusqu'à l'échéance du cache serveur,
 * et aucun nouvel essai avant `retryAfter` si le quota est épuisé.
 */
export function ratingsOf(item: ItemRef, imdbId?: string): Promise<Json> {
  const hit = ratingsDone.get(item.key);
  if (hit && Date.now() < hit.until) return Promise.resolve(hit.notes);
  if (!ratingsPending.has(item.key)) {
    // api() lève tout de suite sans lastAddon configuré : passé par une promesse, l'échec reste silencieux.
    const p = Promise.resolve().then(() => api('mdblist/' + item.type + '/' + (imdbId || item.id))).then(
      (json: Json) => {
        // Quota épuisé : 200 avec `unavailable` (TMDB seul, sans erreur).
        if (json && json.unavailable) ratingsDone.set(item.key, { notes: {}, until: Date.now() + retryMs(json.retryAfter) });
        else ratingsDone.set(item.key, { notes: (json && json.ratings) || {}, until: untilOf(json && json.expiresAt) });
      },
      () => {
        // Échec réseau ou amont : pas de puce, nouvel essai dans 10 minutes.
        ratingsDone.set(item.key, { notes: {}, until: Date.now() + RATINGS_FAILED_MS });
      },
    ).then(() => {
      ratingsPending.delete(item.key);
      return ratingsDone.get(item.key)!.notes;
    });
    ratingsPending.set(item.key, p);
  }
  return ratingsPending.get(item.key)!;
}

/** Ajoute les notes à un détail déjà chargé (le détail TMDB n'est pas redemandé). */
const withRatings = (item: ItemRef, d: Json) => ratingsOf(item, d.imdbId).then((notes) => {
  d.ratings = notes;
  return d;
});

/** `ratings` : appelle aussi MDBList ; sinon `ratings` reste vide. */
export async function fetchDetail(item: ItemRef, { ratings = false } = {}) {
  const append = (item.type === 'tv' ? 'videos,images,external_ids,content_ratings' : 'videos,images,external_ids,release_dates,watch/providers') + ',translations';
  const raw = await tmdb(item.type + '/' + item.id, { append_to_response: append, include_image_language: IMAGE_LANGS, include_video_language: videoLanguages() });
  let overview = raw.overview || '';
  if (!overview) {
    try {
      overview = (await tmdb(item.type + '/' + item.id, { language: 'en-US' })).overview || '';
    } catch (_) { /* repli silencieux */ }
  }
  const imdbId = raw.imdb_id || (raw.external_ids && raw.external_ids.imdb_id) || '';
  const notes = ratings ? await ratingsOf(item, imdbId) : {};
  let providers: { logo: string; name: string }[] = [];
  try {
    providers = (await fetchProviders(item.type, item.id)).flatrate.slice(0, 3);
  } catch (_) { /* pas de pastilles */ }
  const runtime = item.type === 'movie' ? Number(raw.runtime) || 0 : Number((raw.episode_run_time || [])[0]) || 0;
  const tl = titleAndLogo(raw, 'w500');
  return {
    providers,
    seasons: raw.number_of_seasons || 0,
    name: tl.name || item.name,
    logo: tl.logo,
    overview,
    tagline: raw.tagline || '',
    // Fond du titre : les éléments compacts (recommandations IA) n'en portent pas, l'aperçu le reprend d'ici.
    backdrop: IMG('w780', raw.backdrop_path),
    ...trailerFields(await videosOf(raw, item.type, item.id)),
    genres: (raw.genres || []).map((g: Json) => g.name),
    minutes: runtime,
    runtime: fmtMin(runtime),
    cert: certification(raw, item.type),
    note: item.type === 'tv' ? seriesNote(raw) : '',
    released: item.type === 'tv' ? releasedByDate(raw.first_air_date, todayStr()) : availOf(raw).available,
    cinemaSince: item.type === 'movie' ? availOf(raw).cinemaSince : null,
    ratings: notes,
    imdbId,
    vote: fmtNum(raw.vote_average, 1),
    votes: Number(raw.vote_count) || 0,
  };
}

/** Langues demandées pour les vidéos : la langue choisie, l'anglais, puis les vidéos sans langue. */
export const videoLanguages = () => includeVideoLanguages(trailerLang());

/**
 * Vidéos du titre, complétées si la langue choisie n'a pas de bande-annonce doublée (saison 1 pour une série,
 * variantes régionales pour un film, anglais en dernier recours).
 */
export async function videosOf(raw: Json, type: string, id: unknown) {
  const list = (raw.videos && raw.videos.results) || [];
  return completeVideos(list, type as 'movie' | 'tv', id as string | number, trailerLang(), (path, params) => tmdb(path, params));
}

/**
 * Détail d'un titre, mis en cache. `ratings: true` ajoute les notes MDBList (à demander seulement là où elles sont
 * affichées). Un détail déjà en cache n'est pas redemandé à TMDB : seules les notes manquantes sont chargées.
 */
export function getDetail(item: ItemRef, { ratings = false } = {}): Promise<Json> {
  if (!detailPromises.has(item.key)) {
    const p = fetchDetail(item, { ratings })
      .then((d: Json) => {
        state.details.set(item.key, d);
        return d;
      })
      .catch(() => {
        detailPromises.delete(item.key);
        return null;
      });
    detailPromises.set(item.key, p);
  }
  const base = detailPromises.get(item.key);
  return ratings ? base.then((d: Json) => (d ? withRatings(item, d) : null)) : base;
}
