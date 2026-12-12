/* Port du prototype (voir tools/port-prototype.mjs). */
import { bonusLast, canonFromFiche, canonSummary, seedCanon } from '../data/series';
import { canonical } from './seasons';
import { fetchServerMeta, tmdb, type Json } from '../data/lt';
import { getOriginalTitles, getRegion, getVideoLang } from '../data/prefs';
import { displayTitle, IMAGE_LANGS, translatedTitle } from '../data/titles';
import { isVoVideo, sortVideos, trailerLang, type TmdbVideo } from '../data/trailers';
import { availOf, certLabel, certification, pickLogo, register, toItem, trailerFields, videoLanguages, videosOf } from './catalog';
import { IMG } from './constants';
import { names } from './util';
import { t } from '../i18n';

export type FicheModel = ReturnType<typeof buildModel> & { serverMeta?: Awaited<ReturnType<typeof fetchServerMeta>> | null };
export const fullCache = new Map<string, Promise<FicheModel>>();
export const STATUS_FR: Record<string, string> = {
  Released: t('Sorti'), 'Returning Series': t('En cours'), Ended: t('Terminée'), Canceled: t('Annulée'),
  'In Production': t('En production'), 'Post Production': t('En postproduction'), Planned: t('Prévu'), Rumored: t('Rumeur'),
};
export const VIDEO_TYPE: Record<string, [string, number]> = {
  Trailer: [t('Bande-annonce'), 0], Teaser: [t('Teaser'), 1], Featurette: [t('Featurette'), 2],
  'Behind the Scenes': [t('Making-of'), 3], Clip: [t('Extrait'), 4], Bloopers: [t('Bêtisier'), 5], 'Opening Credits': [t('Générique'), 6],
};

export function frReleaseDate(raw: Json): string {
  const fr = ((raw.release_dates && raw.release_dates.results) || []).find((x: Json) => x.iso_3166_1 === getRegion().code);
  if (!fr) return '';
  const dates: Json[] = (fr.release_dates || []).filter((d: Json) => d.release_date);
  const th = dates.filter((d) => d.type === 3 || d.type === 2);
  const pool: string[] = (th.length ? th : dates).map((d) => d.release_date.slice(0, 10)).sort();
  return pool[0] || '';
}

export function buildModel(type: string, id: string | number, raw: Json, en: Json, canon: Parameters<typeof canonSummary>[0] | null) {
  const sum = canon ? canonSummary(canon, new Date().toISOString().slice(0, 10)) : null;
  const isTv = type === 'tv';
  const crew: Json[] = (raw.credits && raw.credits.crew) || [];
  const uniq = (list: string[]) => Array.from(new Set(list));
  const pref = trailerLang();
  const rawVideos: (TmdbVideo & { type: string })[] = (raw.videos && raw.videos.results) || [];
  const videos = sortVideos(rawVideos
    .filter((v) => v.site === 'YouTube' && v.key && VIDEO_TYPE[v.type]), (v) => VIDEO_TYPE[v.type][1], pref)
    .slice(0, 14)
    .map((v) => ({ key: v.key, name: v.name || '', label: VIDEO_TYPE[v.type][0], vo: isVoVideo(v, pref) }));
  const recs: Json[] = ((raw.recommendations && raw.recommendations.results) || []);
  const sims: Json[] = ((raw.similar && raw.similar.results) || []);
  const recList = (recs.length ? recs : sims).filter((r) => r.poster_path && (r.release_date || r.first_air_date || '9999').slice(0, 10) <= new Date().toISOString().slice(0, 10)).slice(0, 20).map((r) => register(toItem(r, type)));
  const runtime = isTv
    ? Number((raw.episode_run_time || [])[0]) || Number(raw.last_episode_to_air && raw.last_episode_to_air.runtime) || 0
    : Number(raw.runtime) || 0;
  const origLang: string = raw.original_language || '';
  const spoken = uniq([origLang, ...((raw.spoken_languages || []).map((l: Json) => l.iso_639_1))].filter(Boolean));
  return {
    type, id: String(id), key: type + ':' + id,
    name: displayTitle(raw, getOriginalTitles()) || t('Sans titre'),
    translated: translatedTitle(raw),
    original: raw.original_title || raw.original_name || '',
    tagline: raw.tagline || (en && en.tagline) || '',
    overview: raw.overview || (en && en.overview) || '',
    year: String(raw.release_date || raw.first_air_date || '').slice(0, 4),
    backdropPath: raw.backdrop_path || '',
    posterPath: raw.poster_path || '',
    logo: pickLogo(raw.images && raw.images.logos, 'w780', origLang),
    ...trailerFields(raw.videos && raw.videos.results),
    videos,
    genres: (raw.genres || []).map((g: Json) => g.name) as string[],
    // Identifiants et origine TMDB : reconnaissance d'un anime (data/anime.ts) pour les réglages de langue.
    genreIds: (raw.genres || []).map((g: Json) => g.id) as number[],
    origLangCode: origLang,
    originCountry: (raw.origin_country || (raw.production_countries || []).map((c: Json) => c.iso_3166_1)) as string[],
    minutes: runtime,
    certRaw: certification(raw, type),
    cinemaSince: type === 'movie' ? availOf(raw).cinemaSince : null,
    cert: certLabel(certification(raw, type)),
    // Numérotation canonique de lastAddon quand elle existe ; sinon saisons TMDB.
    canon: canon || null,
    seasons: bonusLast(sum ? sum.seasons : raw.seasons || []),
    nSeasons: sum ? sum.nSeasons : raw.number_of_seasons || 0,
    nEpisodes: sum ? sum.nEpisodes : raw.number_of_episodes || 0,
    status: STATUS_FR[raw.status] || raw.status || '',
    next: sum
      ? (sum.next ? { airDate: sum.next.airDate, code: 'S' + sum.next.season + ' · É' + sum.next.episode, name: sum.next.name, season: sum.next.season, episode: sum.next.episode } : null)
      : raw.next_episode_to_air
      ? { airDate: raw.next_episode_to_air.air_date || '', code: 'S' + raw.next_episode_to_air.season_number + ' · É' + raw.next_episode_to_air.episode_number, name: raw.next_episode_to_air.name || '', season: raw.next_episode_to_air.season_number, episode: raw.next_episode_to_air.episode_number }
      : null,
    lastAired: sum ? sum.lastAired : raw.last_episode_to_air ? { season_number: raw.last_episode_to_air.season_number, episode_number: raw.last_episode_to_air.episode_number } : null,
    tvdbId: (raw.external_ids && raw.external_ids.tvdb_id) || null,
    imdbId: raw.imdb_id || (raw.external_ids && raw.external_ids.imdb_id) || '',
    vote: raw.vote_average || 0,
    votes: raw.vote_count || 0,
    cast: ((raw.credits && raw.credits.cast) || [] as Json[]).slice(0, 15).map((p: Json) => ({ id: p.id, name: p.name, role: p.character || '', photo: IMG('w185', p.profile_path) })),
    directors: (isTv ? (raw.created_by || []).map((p: Json) => ({ id: p.id, name: p.name })) : crew.filter((p) => p.job === 'Director').map((p) => ({ id: p.id, name: p.name }))) as { id: number; name: string }[],
    writers: isTv ? [] : (() => { const seen = new Set<number>(); return crew.filter((p) => [t('Screenplay'), t('Writer'), t('Story')].includes(p.job)).filter((p) => !seen.has(p.id) && seen.add(p.id)).slice(0, 3).map((p) => ({ id: p.id, name: p.name })); })(),
    countries: (raw.production_countries || []).map((c: Json) => names('region', c.iso_3166_1)).concat(!(raw.production_countries || []).length ? (raw.origin_country || []).map((c: string) => names('region', c)) : []) as string[],
    origLang: origLang ? names('language', origLang) : '',
    spoken: spoken.map((c) => names('language', c)),
    companies: (raw.production_companies || []).map((c: Json) => c.name).slice(0, 5) as string[],
    networks: (raw.networks || []).map((c: Json) => c.name).slice(0, 4) as string[],
    budget: raw.budget || 0,
    revenue: raw.revenue || 0,
    releaseFR: isTv ? raw.first_air_date || '' : frReleaseDate(raw) || raw.release_date || '',
    lastAir: isTv ? raw.last_air_date || '' : '',
    collection: raw.belongs_to_collection ? { id: raw.belongs_to_collection.id, name: raw.belongs_to_collection.name } : null,
    recs: recList,
    homepage: raw.homepage || '',
  };
}

/** Langue des épisodes de la fiche serveur (route /meta, sans paramètre de langue : défaut fr-FR côté lastAddon). */
const SERVER_META_LANG = 'fr-FR';

/**
 * Modèle complet d'un titre (TMDB). `opts.server` : demande aussi la fiche serveur, lancée en parallèle de TMDB ; ses
 * notes, son membre TVDB et ses épisodes remplacent alors les appels séparés (`model.serverMeta`, null si indisponible).
 */
export function fetchFull(type: string, id: string | number, opts: { server?: boolean } = {}): Promise<FicheModel> {
  const key = type + ':' + id;
  if (!fullCache.has(key)) {
    const append = (type === 'tv' ? 'videos,images,credits,external_ids,content_ratings' : 'videos,images,credits,external_ids,release_dates,watch/providers') + ',recommendations,similar';
    const p = (async () => {
      const serverP = opts.server ? fetchServerMeta(type === 'tv' ? 'series' : 'movie', id).catch(() => null) : null;
      const raw = await tmdb(type + '/' + id, { append_to_response: append, include_image_language: IMAGE_LANGS, include_video_language: videoLanguages() });
      raw.videos = { results: await videosOf(raw, type, id) };
      const serverMeta = serverP ? await serverP : null;
      // Épisodes de la fiche : seulement dans la langue du serveur, pour que la numérotation et les textes restent ceux demandés.
      if (type === 'tv' && serverMeta && getVideoLang().tag === SERVER_META_LANG) {
        const seeded = canonFromFiche(serverMeta.episodes);
        if (seeded) seedCanon(id, SERVER_META_LANG, seeded);
      }
      const canon = type === 'tv' ? await canonical(id) : null;
      let en = null;
      if (!raw.overview || !raw.tagline) {
        try { en = await tmdb(type + '/' + id, { language: 'en-US' }); } catch (_) { /* repli silencieux */ }
      }
      const model: FicheModel = buildModel(type, id, raw, en, canon);
      model.serverMeta = serverMeta;
      return model;
    })();
    p.catch(() => fullCache.delete(key));
    fullCache.set(key, p);
  }
  return fullCache.get(key) as Promise<FicheModel>;
}
