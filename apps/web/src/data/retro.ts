/*
 * Rétrospective de l'année (#/retro, LAST-1691) et récap mensuel (#/retro/2026-11, LAST-1699) : agrégations pures, sans
 * DOM ni réseau.
 * Source : les lectures de l'année renvoyées par le serveur (une ligne par film ou épisode, date de dernière lecture et
 * temps regardé ; jamais les marquages « vu » manuels) et, pour les titres les plus regardés, les fiches TMDB (`TitleMeta`
 * de stats.ts : genres, crédits, affiche, année). Les dates sont recoupées dans le fuseau de l'appareil.
 */
import { pad2 } from './format';
import { daypartOf, localDayKey, type TitleMeta } from './stats';
import type { YearPlayDto } from './userApi';
import { t as tr, intlLocale } from '../i18n';
import { addAt, countAt } from './arrays';

/** Fiches TMDB chargées au plus pour une rétrospective (les titres les plus regardés d'abord). */
const RETRO_DETAIL_LIMIT = 80;
const DEFAULT_MOVIE_MIN = 110;
const DEFAULT_EPISODE_MIN = 45;

/** Une lecture de l'année, en heure locale. `key` : `movie:550` ou `tv:1399`. */
export interface RetroPlay {
  key: string;
  type: 'movie' | 'tv';
  id: number;
  season: number;
  episode: number;
  /** Minutes regardées (0 : durée inconnue, estimée au calcul). */
  minutes: number;
  finished: boolean;
  at: number;
}

/**
 * Lectures du serveur → lectures de l'année `year` à l'heure locale (le serveur renvoie un jour de marge). `month`
 * (1 à 12) : seulement ce mois-là (récap mensuel, LAST-1699).
 */
export function playsOfYear(items: readonly YearPlayDto[], year: number, month?: number): RetroPlay[] {
  const out: RetroPlay[] = [];
  for (const it of items) {
    const at = Date.parse(it.at);
    if (!Number.isFinite(at) || !Number.isFinite(it.tmdbId)) continue;
    const d = new Date(at);
    if (d.getFullYear() !== year || (month !== undefined && d.getMonth() + 1 !== month)) continue;
    const type = it.type === 'series' ? 'tv' : 'movie';
    out.push({
      key: type + ':' + it.tmdbId,
      type,
      id: it.tmdbId,
      season: Number(it.season) || 0,
      episode: Number(it.episode) || 0,
      minutes: Math.max(0, Number(it.watchedSec) || 0) / 60,
      finished: !!it.finished,
      at,
    });
  }
  return dropBulkWrites(out.sort((a, b) => a.at - b.at));
}

/** Écart maximal entre deux écritures d'une même rafale d'import, en millisecondes. */
const BULK_GAP_MS = 120_000;
/** Taille à partir de laquelle une rafale est un import, pas une suite de vraies lectures. */
const BULK_MIN_RUN = 3;

/**
 * Écarte les rafales d'écritures : au moins trois lectures « finies » à moins de deux minutes d'intervalle ne peuvent
 * pas avoir été regardées (chacune dure au moins 5 minutes). Ce sont des progressions reprises d'un autre service,
 * enregistrées avant que le serveur ne les distingue (LAST-1698). `plays` doit être trié par date.
 */
export function dropBulkWrites(plays: readonly RetroPlay[]): RetroPlay[] {
  const out: RetroPlay[] = [];
  let run: RetroPlay[] = [];
  const flush = (): void => {
    if (run.length < BULK_MIN_RUN) out.push(...run);
    run = [];
  };
  for (const p of plays) {
    const last = run[run.length - 1];
    if (last && p.at - last.at >= BULK_GAP_MS) flush();
    run.push(p);
  }
  flush();
  return out;
}

/**
 * Année proposée à `now` : décembre et janvier montrent l'année qui se termine (ou vient de finir) ; le reste de
 * l'année, la précédente, complète.
 */
export function retroYearFor(now: number): number {
  const d = new Date(now);
  return d.getMonth() === 11 ? d.getFullYear() : d.getFullYear() - 1;
}

/** Mois du récap mensuel proposé à `now` : le mois précédent, complet (`month` de 1 à 12). */
export function recapMonthFor(now: number): { year: number; month: number } {
  const d = new Date(now);
  return d.getMonth() === 0 ? { year: d.getFullYear() - 1, month: 12 } : { year: d.getFullYear(), month: d.getMonth() };
}

/** Jours du mois où le récap du mois précédent est mis en avant (carte de l'accueil, notification). */
const RECAP_WINDOW_DAYS = 7;

/** Vrai pendant les premiers jours du mois : le récap du mois précédent est mis en avant. */
export function isRecapWindow(now: number): boolean {
  return new Date(now).getDate() <= RECAP_WINDOW_DAYS;
}

/** Vrai en décembre et en janvier : la rétrospective est mise en avant (menu du profil, page Statistiques). */
export function isRetroSeason(now: number): boolean {
  const m = new Date(now).getMonth();
  return m === 11 || m === 0;
}

/** Titres à détailler : les plus regardés (minutes) d'abord, au plus `limit`. */
export function retroDetailTargets(plays: readonly RetroPlay[], limit: number = RETRO_DETAIL_LIMIT): Array<{ key: string; type: 'movie' | 'tv'; id: number }> {
  const byKey = new Map<string, { key: string; type: 'movie' | 'tv'; id: number; minutes: number; n: number }>();
  for (const p of plays) {
    const cur = byKey.get(p.key) ?? { key: p.key, type: p.type, id: p.id, minutes: 0, n: 0 };
    cur.minutes += p.minutes;
    cur.n++;
    byKey.set(p.key, cur);
  }
  return [...byKey.values()]
    .sort((a, b) => b.minutes - a.minutes || b.n - a.n || a.key.localeCompare(b.key))
    .slice(0, limit)
    .map(({ key, type, id }) => ({ key, type, id }));
}

type PersonaId = 'night' | 'marathon' | 'series' | 'cinephile' | 'nostalgic' | 'explorer' | 'weekend' | 'loyal' | 'curious';

interface RetroTitle {
  key: string;
  type: 'movie' | 'tv';
  /** Nom TMDB, ou null si la fiche n'a pas pu être chargée. */
  name: string | null;
  poster: string;
  year: number;
  minutes: number;
  /** Épisodes terminés (séries) ; 1 pour un film terminé. */
  count: number;
}

export interface RetroResult {
  year: number;
  empty: boolean;
  totals: {
    minutes: number;
    movies: number;
    episodes: number;
    series: number;
    titles: number;
    /** Jours avec au moins une lecture. */
    days: number;
    /** Part des minutes estimées (durée inconnue), de 0 à 1. */
    estimatedShare: number;
  };
  /** Minutes par mois (janvier en premier). */
  months: number[];
  /** Minutes par jour de la semaine (lundi en premier). */
  weekday: number[];
  /** Minutes par tranche de la journée (voir DAYPARTS de stats.ts). */
  dayparts: number[];
  topMovies: RetroTitle[];
  topSeries: RetroTitle[];
  genres: Array<{ name: string; minutes: number; share: number }>;
  people: Array<{ id: number; name: string; minutes: number; titles: number }>;
  /** Le plus d'épisodes d'une même série en un jour. */
  binge: { key: string; name: string | null; poster: string; episodes: number; day: string; list: Array<{ season: number; episode: number }> } | null;
  /** Le jour le plus regardé. */
  recordDay: { day: string; minutes: number; titles: number } | null;
  /** La lecture finie le plus tard dans la nuit (entre minuit et 5 h). */
  lateNight: { at: number; name: string | null } | null;
  firstPlay: { at: number; name: string | null; key: string } | null;
  /** Décennie de sortie la plus regardée (titres détaillés). */
  decade: number | null;
  persona: { id: PersonaId; genre?: string };
  /** Récap mensuel : le mois (1 à 12) ; `null` pour la rétrospective de l'année. */
  month: number | null;
}

/** En dessous, un film a seulement été ouvert (vérifier une scène, montrer un passage) : il ne compte pas (LAST-1702). */
const MOVIE_MIN_MINUTES = 10;

/**
 * Films à ignorer : moins de MOVIE_MIN_MINUTES regardées au total sur la période, toutes lectures confondues. Une lecture
 * sans durée connue (minutes à 0) mais terminée garde le film. Les épisodes ne sont pas concernés.
 */
export function glancedMovies(plays: readonly RetroPlay[]): Set<string> {
  const total = new Map<string, number>();
  const keep = new Set<string>();
  for (const p of plays) {
    if (p.type !== 'movie') continue;
    total.set(p.key, (total.get(p.key) ?? 0) + p.minutes);
    if (p.minutes <= 0 && p.finished) keep.add(p.key);
  }
  const out = new Set<string>();
  for (const [key, minutes] of total) if (minutes < MOVIE_MIN_MINUTES && !keep.has(key)) out.add(key);
  return out;
}

/** Minutes d'une lecture : temps regardé, sinon durée TMDB d'un titre terminé, sinon une estimation. */
function playMinutes(p: RetroPlay, meta: TitleMeta | undefined): { minutes: number; estimated: boolean } {
  if (p.minutes > 0) return { minutes: p.minutes, estimated: false };
  if (!p.finished) return { minutes: 0, estimated: false };
  if (p.type === 'movie') return meta?.runtime ? { minutes: meta.runtime, estimated: false } : { minutes: DEFAULT_MOVIE_MIN, estimated: true };
  return meta?.episodeRuntime ? { minutes: meta.episodeRuntime, estimated: false } : { minutes: DEFAULT_EPISODE_MIN, estimated: true };
}

const argmax = (a: readonly number[]): number => a.indexOf(Math.max(...a));
const sum = (a: readonly number[]): number => a.reduce((s, v) => s + v, 0);

/** Profil cinéphile : la première règle remplie gagne (ordre du plus marquant au plus général). */
function pickPersona(r: Omit<RetroResult, 'persona'>, seriesMinutes: number, distinctGenres: number): { id: PersonaId; genre?: string } {
  // Seuils en nombre de titres : un mois en demande moins qu'une année.
  const monthly = r.month !== null;
  const total = r.totals.minutes;
  if (total <= 0) return { id: 'curious' };
  if (countAt(r.dayparts, 3) / total >= 0.3) return { id: 'night' };
  if (r.binge && r.binge.episodes >= 6) return { id: 'marathon' };
  if (seriesMinutes / total >= 0.75 && r.totals.series >= 2) return { id: 'series' };
  if ((total - seriesMinutes) / total >= 0.6 && r.totals.movies >= (monthly ? 4 : 12)) return { id: 'cinephile' };
  if (r.decade !== null && r.decade < 2000) return { id: 'nostalgic' };
  if (distinctGenres >= (monthly ? 6 : 10)) return { id: 'explorer' };
  if ((countAt(r.weekday, 5) + countAt(r.weekday, 6)) / total >= 0.5) return { id: 'weekend' };
  if (r.genres[0] && r.genres[0].share >= 0.4) return { id: 'loyal', genre: r.genres[0].name };
  return { id: 'curious' };
}

/** Agrège les lectures de l'année et les fiches TMDB disponibles. Ne fait aucun appel. */
export function computeRetro({ plays, metas, year, month = null }: { plays: readonly RetroPlay[]; metas: ReadonlyMap<string, TitleMeta>; year: number; month?: number | null }): RetroResult {
  const months = new Array<number>(12).fill(0);
  const weekday = new Array<number>(7).fill(0);
  const dayparts = [0, 0, 0, 0];
  const titles = new Map<string, RetroTitle>();
  const genres = new Map<string, number>();
  const people = new Map<number, { id: number; name: string; minutes: number; titles: Set<string> }>();
  const days = new Map<string, { minutes: number; titles: Set<string> }>();
  const bingeEps = new Map<string, Array<{ season: number; episode: number }>>(); // « jour|clé » → épisodes terminés
  const decadeMinutes = new Map<number, number>();
  let minutes = 0;
  let estimated = 0;
  let seriesMinutes = 0;
  let episodes = 0;
  let lateNight: { at: number; key: string; score: number } | null = null;
  let first: RetroPlay | null = null;
  const skipped = glancedMovies(plays);

  for (const p of plays) {
    if (skipped.has(p.key)) continue;
    const meta = metas.get(p.key);
    const m = playMinutes(p, meta);
    if (m.minutes <= 0) continue;
    if (!first) first = p;
    minutes += m.minutes;
    if (m.estimated) estimated += m.minutes;
    if (p.type === 'tv') seriesMinutes += m.minutes;
    const d = new Date(p.at);
    addAt(months, d.getMonth(), m.minutes);
    addAt(weekday, (d.getDay() + 6) % 7, m.minutes);
    addAt(dayparts, daypartOf(d.getHours()), m.minutes);
    const day = localDayKey(p.at);
    const dayStat = days.get(day) ?? { minutes: 0, titles: new Set<string>() };
    dayStat.minutes += m.minutes;
    dayStat.titles.add(p.key);
    days.set(day, dayStat);
    const t = titles.get(p.key) ?? { key: p.key, type: p.type, name: meta?.name ?? null, poster: meta?.poster ?? '', year: meta?.year ?? 0, minutes: 0, count: 0 };
    t.minutes += m.minutes;
    if (p.finished && (p.type === 'movie' || p.season > 0)) t.count = p.type === 'movie' ? 1 : t.count + 1;
    titles.set(p.key, t);
    if (p.type === 'tv' && p.finished && p.season > 0) {
      episodes++;
      const bk = day + '|' + p.key;
      const eps = bingeEps.get(bk) ?? [];
      if (!eps.some((e) => e.season === p.season && e.episode === p.episode)) eps.push({ season: p.season, episode: p.episode });
      bingeEps.set(bk, eps);
    }
    const hour = d.getHours();
    if (hour < 5) {
      const score = hour * 60 + d.getMinutes();
      if (!lateNight || score > lateNight.score) lateNight = { at: p.at, key: p.key, score };
    }
    if (!meta) continue;
    for (const g of meta.genres) genres.set(g, (genres.get(g) ?? 0) + m.minutes);
    if (meta.year) {
      const dec = Math.floor(meta.year / 10) * 10;
      decadeMinutes.set(dec, (decadeMinutes.get(dec) ?? 0) + m.minutes);
    }
    for (const person of meta.people) {
      if (person.role !== 'cast') continue;
      const cur = people.get(person.id) ?? { id: person.id, name: person.name, minutes: 0, titles: new Set<string>() };
      cur.minutes += m.minutes;
      cur.titles.add(p.key);
      people.set(person.id, cur);
    }
  }

  const all = [...titles.values()];
  const byMinutes = (a: RetroTitle, b: RetroTitle): number => b.minutes - a.minutes || b.count - a.count || a.key.localeCompare(b.key);
  const movies = all.filter((t) => t.type === 'movie');
  const series = all.filter((t) => t.type === 'tv');
  const genreTotal = sum([...genres.values()]);
  let binge: RetroResult['binge'] = null;
  for (const [bk, eps] of bingeEps) {
    const [day = '', key = ''] = bk.split('|');
    const n = eps.length;
    if (!binge || n > binge.episodes || (n === binge.episodes && day < binge.day)) {
      const t = titles.get(key);
      const list = [...eps].sort((a, b) => a.season - b.season || a.episode - b.episode);
      binge = { key, name: t?.name ?? null, poster: t?.poster ?? '', episodes: n, day, list };
    }
  }
  let recordDay: RetroResult['recordDay'] = null;
  for (const [day, s] of days) {
    if (!recordDay || s.minutes > recordDay.minutes || (s.minutes === recordDay.minutes && day < recordDay.day)) recordDay = { day, minutes: s.minutes, titles: s.titles.size };
  }
  let decade: number | null = null;
  for (const [dec, m] of decadeMinutes) if (decade === null || m > (decadeMinutes.get(decade) ?? 0) || (m === decadeMinutes.get(decade) && dec > decade)) decade = dec;

  const base: Omit<RetroResult, 'persona'> = {
    year,
    empty: minutes <= 0,
    totals: {
      minutes,
      movies: movies.filter((t) => t.count > 0).length,
      episodes,
      series: series.length,
      titles: all.length,
      days: days.size,
      estimatedShare: minutes > 0 ? estimated / minutes : 0,
    },
    months,
    weekday,
    dayparts,
    topMovies: movies.sort(byMinutes).slice(0, 5),
    topSeries: series.sort(byMinutes).slice(0, 5),
    genres: [...genres]
      .map(([name, m]) => ({ name, minutes: m, share: genreTotal > 0 ? m / genreTotal : 0 }))
      .sort((a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name, intlLocale()))
      .slice(0, 5),
    people: [...people.values()]
      .map((p) => ({ id: p.id, name: p.name, minutes: p.minutes, titles: p.titles.size }))
      .sort((a, b) => b.minutes - a.minutes || b.titles - a.titles || a.name.localeCompare(b.name, intlLocale()))
      .slice(0, 5),
    binge,
    recordDay,
    lateNight: lateNight ? { at: lateNight.at, name: titles.get(lateNight.key)?.name ?? null } : null,
    firstPlay: first ? { at: first.at, name: titles.get(first.key)?.name ?? null, key: first.key } : null,
    decade,
    month,
  };
  return { ...base, persona: pickPersona(base, seriesMinutes, genres.size) };
}

/** Mois le plus regardé (0 = janvier), ou -1 si aucun. */
export const bestMonth = (r: Pick<RetroResult, 'months'>): number => (sum(r.months) > 0 ? argmax(r.months) : -1);
/** Jour de la semaine préféré (0 = lundi), ou -1. */
export const bestWeekday = (r: Pick<RetroResult, 'weekday'>): number => (sum(r.weekday) > 0 ? argmax(r.weekday) : -1);
/** Tranche de la journée préférée (voir DAYPARTS), ou -1. */
export const bestDaypart = (r: Pick<RetroResult, 'dayparts'>): number => (sum(r.dayparts) > 0 ? argmax(r.dayparts) : -1);

/** Heure locale « 2 h 47 » d'un instant. */
export function clockLabel(ts: number): string {
  const d = new Date(ts);
  return tr('{h} h {m}', { h: d.getHours(), m: pad2(d.getMinutes()) });
}

/** Textes des profils cinéphiles : emoji, nom, phrase. */
export function personaText(p: RetroResult['persona']): { emoji: string; name: string; line: string } {
  switch (p.id) {
    case 'night': return { emoji: '🦉', name: tr('Oiseau de nuit'), line: tr('Tes meilleures séances commencent quand tout le monde dort.') };
    case 'marathon': return { emoji: '🏃', name: tr('Pro du marathon'), line: tr('Un seul épisode ? Ce n’est pas ton genre.') };
    case 'series': return { emoji: '📺', name: tr('Accro aux séries'), line: tr('Les génériques de début n’ont plus de secret pour toi.') };
    case 'cinephile': return { emoji: '🎬', name: tr('Œil de cinéphile'), line: tr('Un film, une ambiance : ton canapé est une salle obscure.') };
    case 'nostalgic': return { emoji: '📼', name: tr('Cœur nostalgique'), line: tr('Les classiques ont trouvé en toi leur meilleur public.') };
    case 'explorer': return { emoji: '🧭', name: tr('Esprit explorateur'), line: tr('Aucun genre ne t’arrête : tu as tout essayé.') };
    case 'weekend': return { emoji: '🛋️', name: tr('Pilier du week-end'), line: tr('Samedi, dimanche : le canapé t’appartient.') };
    case 'loyal': return { emoji: '❤️', name: tr('Fan de {genre}', { genre: p.genre ?? '' }), line: tr('Quand on aime, on ne compte pas les heures.') };
    default: return { emoji: '✨', name: tr('Âme curieuse'), line: tr('Un peu de tout, beaucoup de bons moments.') };
  }
}
