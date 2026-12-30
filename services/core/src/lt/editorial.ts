import { createHash } from 'node:crypto';
import type { Config } from '../config/schema.js';
import { isRecord } from '../sources/http.js';
import { aiBadFormat, aiSettings, complete, extractJSON, plainText } from './ai.js';
import { cachedInBlobs } from './blob-cache.js';
import { LtError, type LtContext, serviceKey } from './context.js';
import { tmdbGet } from './providers.js';

const EDITORIAL_MAX = 6;
const EDITORIAL_ASK = 9;
const EDITORIAL_TTL_MS = 8 * 24 * 3600e3;
const FAILURE_PAUSE_MS = 10 * 60e3;
const MIN_RESULTS = 40;
const LANGUAGE = /^[a-z]{2,3}(-(?:[A-Z]{2}|\d{3}))?$/;
const DEFAULT_LANGUAGE = 'fr-FR';

const GENRES: Record<string, { movie?: number; tv?: number }> = {
  action: { movie: 28, tv: 10759 },
  adventure: { movie: 12, tv: 10759 },
  animation: { movie: 16, tv: 16 },
  comedy: { movie: 35, tv: 35 },
  crime: { movie: 80, tv: 80 },
  documentary: { movie: 99, tv: 99 },
  drama: { movie: 18, tv: 18 },
  family: { movie: 10751, tv: 10751 },
  fantasy: { movie: 14, tv: 10765 },
  history: { movie: 36, tv: 10768 },
  horror: { movie: 27 },
  music: { movie: 10402 },
  mystery: { movie: 9648, tv: 9648 },
  romance: { movie: 10749 },
  scifi: { movie: 878, tv: 10765 },
  thriller: { movie: 53, tv: 9648 },
  war: { movie: 10752, tv: 10768 },
  western: { movie: 37, tv: 37 },
};

const MOODS: Record<string, (type: 'movie' | 'tv') => Record<string, string>> = {
  gem: (type) => ({ sort_by: 'vote_average.desc', 'vote_average.gte': '7', 'vote_count.gte': type === 'tv' ? '30' : '60', 'vote_count.lte': type === 'tv' ? '600' : '1500' }),
  cult: (type) => ({ sort_by: 'vote_count.desc', 'vote_average.gte': '7', 'vote_count.gte': type === 'tv' ? '1500' : '4000' }),
  acclaimed: (type) => ({ sort_by: 'vote_average.desc', 'vote_average.gte': '7.6', 'vote_count.gte': type === 'tv' ? '400' : '1200' }),
  popular: (type) => ({ sort_by: 'popularity.desc', 'vote_count.gte': type === 'tv' ? '100' : '200' }),
};

const TV_NOISE = '10763,10764,10767';

interface EditorialCollection {
  id: string;
  title: string;
  pitch: string;
  type: 'movie' | 'tv';
  params: Record<string, string>;
}

export interface EditorialBody {
  week: string;
  collections: EditorialCollection[];
}

export function isoWeek(now: number): string {
  const d = new Date(now);
  const day = d.getUTCDay() || 7;
  const thursday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 4 - day);
  const year = new Date(thursday).getUTCFullYear();
  const week = Math.ceil(((thursday - Date.UTC(year, 0, 1)) / 864e5 + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

const blobKey = (lang: string, week: string): string => `editorial/v1/${lang}/${week}.json`;

const yearOf = (value: unknown, now: number): number | null => {
  const max = new Date(now).getUTCFullYear();
  return typeof value === 'number' && Number.isInteger(value) && value >= 1900 && value <= max ? value : null;
};
const textOf = (value: unknown, max: number): string => (typeof value === 'string' ? plainText(value.replace(/[*_#`]/g, '')).slice(0, max) : '');

interface Recipe {
  title: string;
  pitch: string;
  type: 'movie' | 'tv';
  genres: number[];
  without: number[];
  from: number | null;
  to: number | null;
  country: string | null;
  language: string | null;
  mood: string;
  maxRuntime: number | null;
  keywords: string[];
}

export function recipeOf(raw: unknown, now: number): Recipe | null {
  if (!isRecord(raw)) return null;
  const title = textOf(raw.t, 70);
  const pitch = textOf(raw.p, 140);
  const type = raw.k === 'tv' ? 'tv' : 'movie';
  const genreIds = (list: unknown): number[] =>
    Array.isArray(list)
      ? [...new Set(list.slice(0, 3).map((g) => (typeof g === 'string' ? GENRES[g.toLowerCase()]?.[type] : undefined)).filter((g): g is number => g !== undefined))]
      : [];
  const genres = genreIds(raw.g);
  const without = genreIds(raw.x).filter((g) => !genres.includes(g));
  let from = yearOf(raw.y1, now);
  let to = yearOf(raw.y2, now);
  if (from !== null && to !== null && from > to) [from, to] = [to, from];
  const country = typeof raw.c === 'string' && /^[A-Z]{2}$/.test(raw.c) ? raw.c : null;
  const language = typeof raw.l === 'string' && /^[a-z]{2}$/.test(raw.l) ? raw.l : null;
  const mood = typeof raw.m === 'string' && raw.m in MOODS ? raw.m : 'popular';
  const runtime = raw.r;
  const maxRuntime = type === 'movie' && typeof runtime === 'number' && Number.isInteger(runtime) && runtime >= 60 && runtime <= 240 ? runtime : null;
  const keywords = Array.isArray(raw.kw)
    ? raw.kw.slice(0, 3).map((k) => textOf(k, 40).toLowerCase()).filter((k) => /^[a-z0-9 '-]{2,40}$/.test(k))
    : [];
  if (title === '' || pitch === '') return null;
  if (!genres.length && from === null && to === null && !country && !language && !keywords.length && mood === 'popular' && maxRuntime === null) return null;
  return { title, pitch, type, genres, without, from, to, country, language, mood, maxRuntime, keywords };
}

export function discoverParams(r: Recipe, keywordIds: number[]): Record<string, string> {
  const dateKey = r.type === 'tv' ? 'first_air_date' : 'primary_release_date';
  const p: Record<string, string> = { include_adult: 'false', ...MOODS[r.mood](r.type) };
  if (r.genres.length) p.with_genres = r.genres.join(',');
  const without = [...r.without.map(String), ...(r.type === 'tv' ? [TV_NOISE] : [])];
  if (without.length) p.without_genres = without.join(',');
  if (r.from !== null) p[`${dateKey}.gte`] = `${r.from}-01-01`;
  if (r.to !== null) p[`${dateKey}.lte`] = `${r.to}-12-31`;
  if (r.country) p.with_origin_country = r.country;
  if (r.language) p.with_original_language = r.language;
  if (r.maxRuntime !== null) p['with_runtime.lte'] = String(r.maxRuntime);
  if (r.type === 'movie') p['with_runtime.gte'] = '60';
  if (keywordIds.length) p.with_keywords = keywordIds.join('|');
  return p;
}

const SYSTEM =
  'Tu es le programmateur éditorial d’une application de films et de séries. Tu inventes des collections thématiques ' +
  'avec une vraie accroche, comme dans un magazine : « Les pépites de 2024 que personne n’a vues », « Un film, un pays : la Corée », ' +
  '« Moins d’1 h 30, promis », « Les séries à finir en un week-end ». Évite les titres génériques (« Films d’action », « Comédies »). ' +
  'Réponds uniquement avec un objet JSON compact {"items":[…]}, sans texte autour. Chaque collection : ' +
  '{"t":"accroche (60 caractères max)","p":"sous-titre qui donne envie (120 caractères max)","k":"movie" ou "tv",' +
  '"g":[genres],"x":[genres à exclure],"y1":année de début,"y2":année de fin,"c":"pays d’origine ISO 3166 (ex. KR)",' +
  '"l":"langue originale ISO 639-1 (ex. ko)","m":"gem|cult|acclaimed|popular","r":durée max en minutes (films),' +
  '"kw":["mots-clés TMDB en anglais, 3 au plus"]}. Tous les champs sauf t, p et k sont facultatifs. ' +
  `Genres possibles : ${Object.keys(GENRES).join(', ')}. ` +
  'm : gem = pépites peu connues mais très bien notées, cult = cultes, acclaimed = acclamés par la critique, popular = populaires. ' +
  'Chaque collection doit être assez large pour contenir au moins 40 titres réels.';

async function askRecipes(ctx: LtContext, config: Config, uiLang: string, now: number, avoid: string[]): Promise<Recipe[]> {
  const date = new Date(now).toISOString().slice(0, 10);
  const text = await complete(ctx, aiSettings(config), {
    temperature: 0.9,
    max_tokens: 1800,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: SYSTEM },
      {
        role: 'user',
        content:
          `Nous sommes le ${date}. Propose ${EDITORIAL_ASK} collections variées (films et séries mêlés, au moins 2 séries), ` +
          'dont une de pépites peu vues, une autour d’un pays, une courte (durée), et au moins une de saison si la date s’y prête. ' +
          `Écris t et p dans la langue « ${uiLang} ».` +
          (avoid.length ? ` N’ajoute aucune de ces collections déjà proposées la semaine dernière : ${avoid.join(' ; ')}.` : ''),
      },
    ],
  });
  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJSON(text));
  } catch {
    throw aiBadFormat();
  }
  const items = isRecord(parsed) && Array.isArray(parsed.items) ? parsed.items : [];
  const recipes = items.map((x) => recipeOf(x, now)).filter((r): r is Recipe => r !== null);
  if (!recipes.length) throw aiBadFormat();
  return recipes;
}

async function keywordIds(ctx: LtContext, token: string, words: string[]): Promise<number[]> {
  const found = await Promise.all(
    words.map(async (word) => {
      const json = await tmdbGet(ctx, token, 'search/keyword', { query: word }).catch(() => null);
      const results = isRecord(json) && Array.isArray(json.results) ? json.results.filter(isRecord) : [];
      const hit = results.find((r) => typeof r.name === 'string' && r.name.toLowerCase() === word) ?? results[0];
      return hit && typeof hit.id === 'number' ? hit.id : null;
    }),
  );
  return found.filter((id): id is number => id !== null);
}

async function resolveRecipe(ctx: LtContext, token: string, r: Recipe, week: string): Promise<EditorialCollection | null> {
  const ids = r.keywords.length ? await keywordIds(ctx, token, r.keywords) : [];
  if (r.keywords.length && !ids.length && !r.genres.length && !r.country && !r.language && r.from === null && r.to === null) return null;
  const params = discoverParams(r, ids);
  const json = await tmdbGet(ctx, token, `discover/${r.type}`, params).catch(() => null);
  const total = isRecord(json) && typeof json.total_results === 'number' ? json.total_results : 0;
  if (total < MIN_RESULTS) return null;
  const id = 'ed-' + createHash('sha256').update(`${week}:${r.title}`).digest('hex').slice(0, 10);
  return { id, title: r.title, pitch: r.pitch, type: r.type, params };
}

async function previousTitles(ctx: LtContext, lang: string, now: number): Promise<string[]> {
  if (!ctx.blobs) return [];
  try {
    const blob = await ctx.blobs.get(blobKey(lang, isoWeek(now - 7 * 864e5)));
    const parsed: unknown = blob ? JSON.parse(blob.body) : null;
    const list = isRecord(parsed) && Array.isArray(parsed.collections) ? parsed.collections.filter(isRecord) : [];
    return list.map((c) => textOf(c.title, 70)).filter(Boolean);
  } catch {
    return [];
  }
}

async function generate(ctx: LtContext, config: Config, lang: string, now: number): Promise<EditorialBody> {
  const week = isoWeek(now);
  const token = serviceKey(config, 'tmdb');
  const recipes = await askRecipes(ctx, config, lang, now, await previousTitles(ctx, lang, now));
  const resolved = await Promise.all(recipes.map((r) => resolveRecipe(ctx, token, r, week).catch(() => null)));
  const seen = new Set<string>();
  const collections = resolved.filter((c): c is EditorialCollection => {
    if (!c || seen.has(c.title.toLowerCase())) return false;
    seen.add(c.title.toLowerCase());
    return true;
  });
  if (!collections.length) throw aiBadFormat();
  return { week, collections: collections.slice(0, EDITORIAL_MAX) };
}

const failures = new Map<string, number>();

export async function editorial(ctx: LtContext, config: Config, query: Record<string, string>, now = Date.now()): Promise<EditorialBody> {
  const lang = query.lang ?? DEFAULT_LANGUAGE;
  if (!LANGUAGE.test(lang)) throw new LtError(400, 'bad_request');
  serviceKey(config, 'openrouter');
  serviceKey(config, 'tmdb');
  const key = blobKey(lang, isoWeek(now));
  const failedAt = failures.get(key);
  if (failedAt !== undefined && now - failedAt < FAILURE_PAUSE_MS) throw new LtError(503, 'editorial_unavailable', undefined, 'openrouter');
  try {
    const body = await cachedInBlobs(ctx, key, EDITORIAL_TTL_MS, () => generate(ctx, config, lang, now), 'openrouter');
    failures.delete(key);
    return body;
  } catch (err) {
    failures.set(key, now);
    throw err;
  }
}
