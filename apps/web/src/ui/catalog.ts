import { hasProviders, movieAvailability, releasedByDate } from '../data/released';
import { dayDiff, todayStr } from './dates';
import { completeVideos, includeVideoLanguages, pickTrailers, trailerLang } from '../data/trailers';
import { isTrailerFailed } from '../data/trailerHealth';
import { api, tmdb } from '../data/lt';
import { getOriginalTitles, getRegion, getVideoLang } from '../data/prefs';
import { displayTitle, IMAGE_LANGS, logoRank, showsOriginal, type TitleContext } from '../data/titles';
import { EMPTY_DETAIL, GENRE_FR, IMG } from './constants';
import { fetchProviders } from './providers';
import { state } from './state';
import { fmtMin, fmtNum } from './util';
import { t as tr, intlLocale } from '../i18n';
import type { Json } from '../data/lt';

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

export function titleContext(): TitleContext {
  const vl = getVideoLang();
  return { lang: vl.lang, region: vl.country, preferOriginal: getOriginalTitles() };
}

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

export function titleAndLogo(raw: Json, size: string): { name: string; logo: string } {
  const name = displayTitle(raw, titleContext());
  return { name, logo: pickLogo(raw.images && raw.images.logos, size, raw.original_language, showsOriginal(raw, name)) };
}

export function trailerFields(videos: unknown) {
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

const ratingsPending = new Map<string, Promise<Json>>();
const ratingsDone = new Map<string, { notes: Json; until: number }>();

const RATINGS_DEFAULT_MS = 3600e3;
const RATINGS_FAILED_MS = 10 * 60e3;

function retryMs(retryAfter: unknown) {
  const s = Number(retryAfter);
  return (Number.isFinite(s) && s > 0 ? s : 3600) * 1000;
}

function untilOf(expiresAt: unknown) {
  const at = Number(expiresAt);
  return Number.isFinite(at) && at > Date.now() ? at : Date.now() + RATINGS_DEFAULT_MS;
}

export function seedRatings(key: string, notes: Json, dueAt: unknown) {
  const at = Number(dueAt);
  const hit = ratingsDone.get(key);
  if ((hit && Date.now() < hit.until) || ratingsPending.has(key)) return;
  if (!notes || typeof notes !== 'object' || !Number.isFinite(at) || at <= Date.now()) return;
  ratingsDone.set(key, { notes, until: at });
}

export function ratingsOf(item: ItemRef, imdbId?: string): Promise<Json> {
  const hit = ratingsDone.get(item.key);
  if (hit && Date.now() < hit.until) return Promise.resolve(hit.notes);
  if (!ratingsPending.has(item.key)) {
    const p = Promise.resolve().then(() => api('mdblist/' + item.type + '/' + (imdbId || item.id))).then(
      (json: Json) => {
        if (json && json.unavailable) ratingsDone.set(item.key, { notes: {}, until: Date.now() + retryMs(json.retryAfter) });
        else ratingsDone.set(item.key, { notes: (json && json.ratings) || {}, until: untilOf(json && json.expiresAt) });
      },
      () => {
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

const withRatings = (item: ItemRef, d: Json) => ratingsOf(item, d.imdbId).then((notes) => {
  d.ratings = notes;
  return d;
});

export async function fetchDetail(item: ItemRef, { ratings = false } = {}) {
  const append = (item.type === 'tv' ? 'videos,images,external_ids,content_ratings' : 'videos,images,external_ids,release_dates,watch/providers') + ',translations';
  const raw = await tmdb(item.type + '/' + item.id, { append_to_response: append, include_image_language: IMAGE_LANGS, include_video_language: videoLanguages() });
  let overview = raw.overview || '';
  if (!overview) {
    try {
      overview = (await tmdb(item.type + '/' + item.id, { language: 'en-US' })).overview || '';
    } catch (_) {}
  }
  const imdbId = raw.imdb_id || (raw.external_ids && raw.external_ids.imdb_id) || '';
  const notes = ratings ? await ratingsOf(item, imdbId) : {};
  let providers: { logo: string; name: string }[] = [];
  try {
    providers = (await fetchProviders(item.type, item.id)).flatrate.slice(0, 3);
  } catch (_) {}
  const runtime = item.type === 'movie' ? Number(raw.runtime) || 0 : Number((raw.episode_run_time || [])[0]) || 0;
  const tl = titleAndLogo(raw, 'w500');
  return {
    providers,
    seasons: raw.number_of_seasons || 0,
    name: tl.name || item.name,
    logo: tl.logo,
    overview,
    tagline: raw.tagline || '',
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

export const videoLanguages = () => includeVideoLanguages(trailerLang());

export async function videosOf(raw: Json, type: string, id: unknown) {
  const list = (raw.videos && raw.videos.results) || [];
  return completeVideos(list, type as 'movie' | 'tv', id as string | number, trailerLang(), (path, params) => tmdb(path, params));
}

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
