/*
 * Moteur de collections : exécute les sources TMDB d'un dossier (catalogue inspiré de Focale, MIT, voir
 * LICENSE-FOCALE.txt) via le proxy lastAddon (`tmdb()`), fusionne, dédoublonne et applique les filtres de l'accueil.
 *
 * Sources gérées : DISCOVER -> discover/{movie|tv}, COMPANY -> discover avec with_companies, COLLECTION -> collection/{id},
 * LIST -> list/{id}, PERSON -> person/{id}/movie_credits (filmographie complète d'un cinéaste, titres dans la langue du profil).
 * Les sources Trakt et addon n'existent pas ici (retirées à l'import, ignorées si elles reviennent).
 *
 * Une « page » de la grille d'un dossier = un lot d'au plus CONCURRENCY sources (page de TMDB `round`), fusionné en
 * alternant les sources pour qu'aucune ne domine. Les lots défilent source par source, puis page TMDB par page TMDB.
 */
import { isKidProfile } from '../auth';
import { pad2 } from '../format';
import { homeFacts, keepVisible, type ItemFacts } from '../homeFilters';
import { kidGenreOk } from '../kid';
import { tmdb } from '../lt';
import type { Params } from '../lt';
import { getRegion } from '../prefs';
import { t as tr } from '../../i18n';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Media = 'movie' | 'tv';
type SourceKind = 'DISCOVER' | 'LIST' | 'COLLECTION' | 'COMPANY' | 'PERSON';
export type SortKey = 'default' | 'popularity' | 'rating' | 'recent';

/** Filtres d'une source, avec les noms du catalogue d'origine. */
export interface SourceFilters {
  voteCountGte?: number;
  voteAverageGte?: number;
  withOriginalLanguage?: string;
  withGenres?: string;
  withoutGenres?: string;
  withKeywords?: string;
  withoutKeywords?: string;
  withCast?: string;
  withCrew?: string;
  watchRegion?: string;
  withWatchProviders?: string;
  withOriginCountry?: string;
  releaseDateGte?: string;
  releaseDateLte?: string;
  withNetworks?: string;
  withCompanies?: string;
  year?: number | string;
  /** Sortis il y a au plus N jours (borne basse calculée à partir d'aujourd'hui : la source reste à jour). */
  releasedWithinDays?: number;
  /** Séries : un épisode diffusé il y a au plus N jours (nouvelles saisons comprises). */
  airedWithinDays?: number;
}

export interface Source {
  kind: SourceKind;
  media: Media;
  name?: string;
  sort?: string;
  /** Identifiant TMDB : liste, collection, société ou personne. */
  id?: number;
  filters?: SourceFilters;
  /** PERSON sans id : nom cherché sur TMDB (search/person). */
  query?: string;
  /** PERSON : métier gardé dans l'équipe technique (« Director » par défaut) ; « Acting » lit les rôles (cast). */
  job?: string;
  /** Source de secours : utilisée seulement si la personne du dossier est introuvable. */
  fallback?: boolean;
}

export interface Folder {
  id: string;
  title: string;
  cover?: string;
  gif?: string;
  logo?: string;
  hero?: string;
  hidden?: boolean;
  /** Surtitre de la tuile dynamique (« Genre », « Saga »…), posé par le catalogue selon la catégorie. */
  kicker?: string;
  /** Visuel de marque (logo d'un service, d'une chaîne, d'un studio) : gardé tel quel, sans nom par-dessus. */
  brand?: boolean;
  sources: Source[];
}

/** Titre TMDB brut, avec son type garanti. */
type RawTitle = Record<string, any> & { media_type: Media; id: number };

const CONCURRENCY = 3;
/** Nombre maximal de tours (pages TMDB) par source : 25 pages, soit 500 titres. */
const MAX_ROUNDS = 25;
const WATCH_TYPES = 'flatrate|free|ads';
const MIN_VOTES_BY_RATING: Record<Media, number> = { movie: 200, tv: 100 };

const todayIso = (d: Date = new Date()): string => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const dateKey = (media: Media): string => (media === 'tv' ? 'first_air_date' : 'primary_release_date');
/** Date ISO décalée de `days` jours (UTC, sans heure). */
export function shiftIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Filtres d'une source -> paramètres discover de TMDB. Les titres non sortis sont exclus (borne haute = aujourd'hui). */
export function mapFilters(f: SourceFilters = {}, media: Media, region: string, today: string = todayIso()): Record<string, string> {
  const tv = media === 'tv';
  const p: Record<string, string> = {};
  const set = (key: string, value: unknown) => {
    if (value !== undefined && value !== null && value !== '') p[key] = String(value);
  };
  set('vote_count.gte', f.voteCountGte);
  set('vote_average.gte', f.voteAverageGte);
  set('with_original_language', f.withOriginalLanguage);
  set('with_genres', f.withGenres);
  set('without_genres', f.withoutGenres);
  set('with_keywords', f.withKeywords);
  set('without_keywords', f.withoutKeywords);
  set('with_cast', f.withCast);
  set('with_crew', f.withCrew);
  set('with_origin_country', f.withOriginCountry);
  set('with_companies', f.withCompanies);
  if (tv) set('with_networks', f.withNetworks); // les réseaux n'existent que pour les séries
  set(`${dateKey(media)}.gte`, f.releaseDateGte ?? (f.releasedWithinDays ? shiftIso(today, -f.releasedWithinDays) : undefined));
  if (tv && f.airedWithinDays) {
    set('air_date.gte', shiftIso(today, -f.airedWithinDays));
    set('air_date.lte', today);
  }
  const lte = f.releaseDateLte && f.releaseDateLte < today ? f.releaseDateLte : today;
  set(`${dateKey(media)}.lte`, lte);
  set(tv ? 'first_air_date_year' : 'primary_release_year', f.year);
  // La région de l'utilisateur remplace celle du catalogue d'origine (le catalogue vise la France ou le Canada).
  if (f.withWatchProviders || f.watchRegion) set('watch_region', region);
  if (f.withWatchProviders) {
    set('with_watch_providers', f.withWatchProviders);
    set('with_watch_monetization_types', WATCH_TYPES);
  }
  return p;
}

/** Tri TMDB d'une source ; les valeurs propres au catalogue (original, rank…) donnent la popularité. */
function sourceSort(sort: string | undefined, media: Media): string {
  const m = /^(popularity|vote_average|vote_count|revenue|primary_release_date|first_air_date)\.(asc|desc)$/.exec(sort ?? '');
  if (m && sort) return m[1]?.endsWith('date') ? `${dateKey(media)}.${m[2]}` : sort;
  if (sort === 'released') return `${dateKey(media)}.desc`;
  return 'popularity.desc';
}

const sortOverride = (sort: SortKey, media: Media): string | null =>
  sort === 'popularity' ? 'popularity.desc' : sort === 'rating' ? 'vote_average.desc' : sort === 'recent' ? `${dateKey(media)}.desc` : null;

export interface TmdbRequest {
  path: string;
  params: Params;
  kind: SourceKind;
}

export interface RequestOpts {
  region?: string;
  today?: string;
  sort?: SortKey;
}

/** Requête TMDB d'une source pour une page ; null si la source est inutilisable ou n'a pas de page à ce rang. */
export function buildRequest(src: Source, page: number, o: RequestOpts = {}): TmdbRequest | null {
  const region = o.region ?? getRegion().code;
  const today = o.today ?? todayIso();
  const sort = o.sort ?? 'default';
  if (src.kind === 'COLLECTION') {
    return src.id && page === 1 ? { path: `collection/${src.id}`, params: {}, kind: 'COLLECTION' } : null;
  }
  if (src.kind === 'LIST') return src.id ? { path: `list/${src.id}`, params: { page: String(page) }, kind: 'LIST' } : null;
  if (src.kind === 'PERSON') {
    return src.id && page === 1 ? { path: `person/${src.id}/${src.media === 'tv' ? 'tv' : 'movie'}_credits`, params: {}, kind: 'PERSON' } : null;
  }
  if (src.kind !== 'DISCOVER' && src.kind !== 'COMPANY') return null; // sources Trakt / addon : ignorées
  if (src.kind === 'COMPANY' && !src.id) return null;
  const filters: SourceFilters = src.kind === 'COMPANY' ? { ...src.filters, withCompanies: String(src.id) } : { ...src.filters };
  const params: Record<string, string> = { ...mapFilters(filters, src.media, region, today) };
  const over = sortOverride(sort, src.media);
  params.sort_by = over ?? sourceSort(src.sort, src.media);
  if (params.sort_by.startsWith('vote_average') && !params['vote_count.gte']) params['vote_count.gte'] = String(MIN_VOTES_BY_RATING[src.media]);
  params.include_adult = 'false';
  params.page = String(page);
  return { path: `discover/${src.media}`, params, kind: src.kind };
}

// ---- Résolution ----

/** Contexte d'une grille : titres déjà montrés, sources épuisées, tri et type demandés. */
export interface ResolveCtx {
  sort: SortKey;
  media: Media | 'all';
  seen: Set<string>;
  exhausted: Set<string>;
  /** Estimation du nombre de titres (somme des totaux TMDB de la première page de chaque source). */
  total: number;
  counted: Set<string>;
  /** Mis à vrai quand la grille est relancée : les requêtes en vol sont abandonnées. */
  cancelled: boolean;
  /** Pays du catalogue des services (voir catalogRegion), fixé à la première page. */
  region?: string;
  /** Vrai : aucun filtre de l'accueil (vus, masqués, « Seulement ce que je possède ») ; seule la garde enfant reste. */
  all: boolean;
  /** Titres retirés par les filtres de l'accueil : la page explique un résultat vide et propose de tout afficher. */
  hidden: number;
  /** Sources qui n'ont pas répondu : la page propose de réessayer au lieu de dire « rien à voir ». */
  failed: number;
  /** Résumé TMDB d'une saga (source COLLECTION), montré en tête de page. */
  overview?: string;
}

export function newCtx(o: { sort?: SortKey; media?: Media | 'all'; all?: boolean } = {}): ResolveCtx {
  return {
    sort: o.sort ?? 'default', media: o.media ?? 'all', seen: new Set(), exhausted: new Set(), total: 0, counted: new Set(), cancelled: false,
    all: !!o.all, hidden: 0, failed: 0,
  };
}

/** Saga (Star Wars, Harry Potter…) : dossier fait seulement de collections TMDB. On la montre en entier, dans l'ordre de sortie. */
export function isSaga(folder: Folder): boolean {
  return folder.sources.length > 0 && folder.sources.every((s) => s.kind === 'COLLECTION');
}

/** Titre réduit à ce que lisent les filtres de l'accueil. */
interface LightTitle extends ItemFacts {
  r: RawTitle;
  type: Media;
  id: number;
  key: string;
  genreIds: number[];
}

export interface ResolveOpts {
  region?: string;
  today?: string;
  /** Filtre « accueil » (vus, masqués, genres bannis). Par défaut keepVisible. */
  visible?: (items: LightTitle[]) => LightTitle[];
  kid?: boolean;
  concurrency?: number;
}

export interface Resolved {
  items: RawTitle[];
  /** Plus rien à charger après cette page. */
  done: boolean;
}

/** Les listes TMDB (route list/{id}) ne sont pas ouvertes sur certains serveurs : on le retient pour la session. */
let listBroken = false;
export const resetListSupport = (): void => { listBroken = false; };

const sourceKey = (folderId: string, i: number) => `${folderId}#${i}`;

// ---- Personnes (filmographies de cinéastes) ----

/** Dossiers dont la personne est introuvable sur TMDB : leurs sources de secours (listes) prennent le relais. */
const personMissing = new Set<string>();
const personMemo = new Map<string, Promise<number | null>>();
export const resetPersonMemo = (): void => { personMemo.clear(); personMissing.clear(); };

const foldName = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Identifiant TMDB d'une personne d'après son nom : le résultat au nom identique qui réalise, sinon le premier qui réalise,
 * sinon le premier au nom identique. Mémorisé pour la session ; null si rien ne correspond.
 */
export function findPerson(name: string, department = 'Directing'): Promise<number | null> {
  const key = `${department}|${foldName(name)}`;
  let p = personMemo.get(key);
  if (!p) {
    p = (async () => {
      const json: any = await tmdb('search/person', { query: name, include_adult: 'false' });
      const list: any[] = (Array.isArray(json?.results) ? json.results : []).filter((r: any) => r && typeof r.id === 'number');
      const same = (r: any) => foldName(String(r.name ?? '')) === foldName(name);
      const dept = (r: any) => r.known_for_department === department;
      const hit = list.find((r) => same(r) && dept(r)) ?? list.find(dept) ?? list.find(same);
      return hit ? Number(hit.id) : null;
    })();
    personMemo.set(key, p);
    p.catch(() => { personMemo.delete(key); });
  }
  return p;
}

/** Source PERSON avec son identifiant (cherché par nom au besoin) ; null, et dossier marqué, si la personne est introuvable. */
async function personSource(s: Source, folderId: string): Promise<Source | null> {
  if (s.id || !s.query) return s;
  const id = await findPerson(s.query, s.job === ACTING ? 'Acting' : 'Directing').catch(() => null);
  if (id) return { ...s, id };
  personMissing.add(folderId);
  return null;
}

/** Sources utilisables d'un dossier. Sans route list/, les listes sont ignorées, ou remplacées par un discover si le dossier n'a rien d'autre. */
export function usableSources(folder: Folder, media: Media | 'all' = 'all', brokenLists: boolean = listBroken, noPerson: boolean = personMissing.has(folder.id)): Source[] {
  let src = folder.sources.filter((s) => (s.kind === 'DISCOVER' || s.kind === 'LIST' || s.kind === 'COLLECTION' || s.kind === 'COMPANY' || s.kind === 'PERSON') && (media === 'all' || s.media === media));
  // Filmographie d'une personne : les listes de secours ne servent que si la personne est introuvable.
  if (src.some((s) => s.kind === 'PERSON')) src = noPerson ? src.filter((s) => s.kind !== 'PERSON') : src.filter((s) => !s.fallback);
  if (brokenLists) {
    const rest = src.filter((s) => s.kind !== 'LIST');
    if (rest.length) src = rest;
    else {
      const seenMedia = new Set<Media>();
      src = src.filter((s) => (seenMedia.has(s.media) ? false : (seenMedia.add(s.media), true)))
        .map((s) => ({ kind: 'DISCOVER' as const, media: s.media, name: s.name, sort: s.sort, filters: { voteCountGte: s.media === 'tv' ? 200 : 500 } }));
    }
  }
  return src;
}

const isoDate = (r: Record<string, any>) => String(r.release_date || r.first_air_date || '').slice(0, 10);

function asTitles(json: any, src: Source): RawTitle[] {
  const list: any[] = Array.isArray(json?.results) ? json.results : Array.isArray(json?.items) ? json.items : Array.isArray(json?.parts) ? json.parts : [];
  const out: RawTitle[] = [];
  for (const r of list) {
    if (!r || typeof r.id !== 'number') continue;
    const mt = r.media_type === 'tv' || r.media_type === 'movie' ? r.media_type : src.media;
    if (src.kind === 'LIST' && r.media_type && r.media_type !== src.media) continue; // une liste mêle films et séries : on garde le type demandé
    out.push({ ...r, media_type: mt } as RawTitle);
  }
  return out;
}

/** Métier PERSON qui lit les rôles d'acteur au lieu de l'équipe technique. */
export const ACTING = 'Acting';
const DOCUMENTARY = 99;
/** Rôle où l'acteur joue son propre rôle (making-of, hommages, émissions) : hors filmographie. */
const SELF_ROLE = /\b(self|himself|herself|themselves|narrator)\b/i;

/** Crédit retenu : le métier demandé ; pour un acteur, ni documentaire ni apparition dans son propre rôle. */
function keepCredit(r: any, job: string): boolean {
  if (job !== ACTING) return r.job === job;
  const genres: unknown[] = Array.isArray(r.genre_ids) ? r.genre_ids : [];
  return !genres.includes(DOCUMENTARY) && !SELF_ROLE.test(String(r.character ?? ''));
}

/** Titres d'une filmographie : le métier demandé seulement, sans doublon, les plus connus d'abord (nombre de votes). */
function personTitles(json: any, src: Source): RawTitle[] {
  const job = src.job ?? 'Director';
  const credits: any[] = (job === ACTING ? json?.cast : json?.crew) ?? [];
  const out = new Map<number, RawTitle>();
  for (const r of Array.isArray(credits) ? credits : []) {
    if (!r || typeof r.id !== 'number' || out.has(r.id) || !keepCredit(r, job)) continue;
    out.set(r.id, { ...r, media_type: src.media } as RawTitle);
  }
  return [...out.values()].sort((a, b) => (Number(b.vote_count) || 0) - (Number(a.vote_count) || 0));
}

const keyOf = (r: RawTitle) => `${r.media_type}:${r.id}`;

/** Alterne les listes : 1er de chacune, puis 2e de chacune… */
export function interleave<T>(lists: T[][]): T[] {
  const out: T[] = [];
  const max = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < max; i += 1) for (const l of lists) { const x = l[i]; if (i < l.length && x !== undefined) out.push(x); }
  return out;
}

function sortTitles(items: RawTitle[], sort: SortKey): RawTitle[] {
  if (sort === 'default') return items;
  const by: Record<Exclude<SortKey, 'default'>, (r: RawTitle) => number | string> = {
    popularity: (r) => r.popularity ?? 0,
    rating: (r) => r.vote_average ?? 0,
    recent: (r) => isoDate(r),
  };
  const f = by[sort];
  return items.slice().sort((a, b) => (f(a) < f(b) ? 1 : f(a) > f(b) ? -1 : 0));
}

// ---- Pays du catalogue d'un service ----

/** Pays essayés quand le service n'a aucun titre dans celui de l'utilisateur (Starz, Hulu, Peacock… n'existent qu'aux États-Unis). */
const FALLBACK_REGIONS = ['US'];
const regionMemo = new Map<string, Promise<string>>();
export const resetRegionMemo = (): void => regionMemo.clear();

const providerSource = (folder: Folder): Source | undefined =>
  folder.sources.find((s) => (s.kind === 'DISCOVER' || s.kind === 'COMPANY') && !!s.filters?.withWatchProviders);

/**
 * Pays dont on montre le catalogue d'un dossier de service : celui de l'utilisateur si le service y a des titres, sinon le
 * pays d'origine du catalogue, puis les États-Unis. Une requête légère par pays essayé, mémorisée par dossier.
 * Sans source de service, ou si TMDB ne répond pas : le pays de l'utilisateur.
 */
export function catalogRegion(folder: Folder, userRegion: string, today: string = todayIso()): Promise<string> {
  const src = providerSource(folder);
  if (!src) return Promise.resolve(userRegion);
  const key = `${folder.id}|${userRegion}`;
  let p = regionMemo.get(key);
  if (!p) {
    const candidates = [...new Set([userRegion, src.filters?.watchRegion, ...FALLBACK_REGIONS].filter((x): x is string => !!x))];
    const probe: Source = { kind: 'DISCOVER', media: src.media, filters: { withWatchProviders: src.filters?.withWatchProviders } };
    p = (async () => {
      for (const region of candidates) {
        const req = buildRequest(probe, 1, { region, today, sort: 'popularity' });
        if (!req) break;
        const json: any = await tmdb(req.path, req.params);
        if (Number(json?.total_results) > 0 || (Array.isArray(json?.results) && json.results.length > 0)) return region;
      }
      return userRegion;
    })();
    regionMemo.set(key, p);
    p.catch(() => { regionMemo.delete(key); });
  }
  return p.catch(() => userRegion);
}

/** Une page de la grille d'un dossier (voir l'en-tête). `page` commence à 1. */
export async function resolveFolder(folder: Folder, page: number, ctx: ResolveCtx = newCtx(), opts: ResolveOpts = {}): Promise<Resolved> {
  const today = opts.today ?? todayIso();
  if (ctx.region === undefined) {
    const found = await catalogRegion(folder, opts.region ?? getRegion().code, today);
    if (ctx.cancelled) return { items: [], done: true };
    ctx.region = found;
  }
  const region = ctx.region;
  const visible = opts.visible ?? keepVisible;
  const kid = opts.kid ?? isKidProfile();
  const k = opts.concurrency ?? CONCURRENCY;
  const wasBroken = listBroken;
  const wasMissing = personMissing.has(folder.id);
  const sources = usableSources(folder, ctx.media);
  const n = sources.length;
  if (!n) return { items: [], done: true };
  const perRound = Math.ceil(n / k);
  const round = Math.floor((page - 1) / perRound) + 1;
  const chunk = (page - 1) % perRound;
  if (round > MAX_ROUNDS) return { items: [], done: true };

  const picked = sources.map((s, i) => ({ s, i })).slice(chunk * k, chunk * k + k);
  const lists = await Promise.all(picked.map(async ({ s: picked0, i }) => {
    let s = picked0;
    const key = sourceKey(folder.id, i);
    if (ctx.exhausted.has(key)) return [] as RawTitle[];
    if (s.kind === 'PERSON' && round === 1) {
      const withId = await personSource(s, folder.id);
      if (!withId) return [];
      s = withId;
    }
    const req = buildRequest(s, round, { region, today, sort: ctx.sort });
    if (!req) { ctx.exhausted.add(key); return []; }
    try {
      const json: any = await tmdb(req.path, req.params);
      const totalPages = Number(json?.total_pages);
      let found = (s.kind === 'PERSON' ? personTitles : asTitles)(json, s);
      if (req.kind === 'COLLECTION') {
        // Les « parts » d'une collection TMDB ne sont pas dans l'ordre : la sélection d'une saga suit l'ordre de sortie.
        found = found.slice().sort((a, b) => (isoDate(a) || '9999').localeCompare(isoDate(b) || '9999'));
        if (!ctx.overview && typeof json?.overview === 'string' && json.overview.trim()) ctx.overview = json.overview.trim();
      }
      if (req.kind === 'COLLECTION' || req.kind === 'PERSON' || (Number.isFinite(totalPages) && round >= totalPages) || !found.length) ctx.exhausted.add(key);
      if (!ctx.counted.has(key)) {
        ctx.counted.add(key);
        const t = Number(json?.total_results ?? json?.item_count ?? found.length);
        ctx.total += Number.isFinite(t) ? t : found.length;
      }
      return found;
    } catch (e) {
      const status = (e as { status?: number } | null)?.status;
      if (req.kind === 'LIST' && (status === 404 || status === 403 || status === 400)) listBroken = true; // route list/ fermée : repli
      else ctx.failed += 1;
      return [];
    }
  }));

  if (ctx.cancelled) return { items: [], done: true };
  if (listBroken && !wasBroken) return resolveFolder(folder, page, ctx, opts); // repli : on relance avec les sources de remplacement
  if (personMissing.has(folder.id) && !wasMissing) return resolveFolder(folder, page, ctx, opts); // personne introuvable : les listes de secours

  const merged = interleave(lists).filter((r) => {
    const key = keyOf(r);
    if (ctx.seen.has(key) || !r.poster_path || r.adult) return false;
    const d = isoDate(r);
    if (!d || d > today) return false; // titre non sorti ou sans date
    return true;
  });
  const light = merged.map((r) => ({ r, type: r.media_type, id: r.id, key: keyOf(r), ...homeFacts(r) }));
  let kept = ctx.all ? light : visible(light);
  ctx.hidden += light.length - kept.length;
  if (kid) kept = kept.filter((x) => kidGenreOk(x.genreIds));
  const items: RawTitle[] = [];
  for (const x of kept) {
    if (ctx.seen.has(x.key)) continue;
    ctx.seen.add(x.key);
    items.push(x.r);
  }
  const allDone = sources.every((_, i) => ctx.exhausted.has(sourceKey(folder.id, i))) || page >= perRound * MAX_ROUNDS;
  return { items: sortTitles(items, ctx.sort), done: allDone };
}

/**
 * Comme resolveFolder, mais enchaîne les pages tant que celle-ci est vide (titres déjà vus ou filtrés), jusqu'à 6 essais.
 * `advance` = nombre de pages consommées (pour infiniteList).
 */
export async function resolveUntil(folder: Folder, page: number, ctx: ResolveCtx, opts: ResolveOpts = {}, min = 6): Promise<Resolved & { advance: number }> {
  const items: RawTitle[] = [];
  let advance = 0;
  let done = false;
  for (let tries = 0; tries < 6 && items.length < min && !done && !ctx.cancelled; tries += 1) {
    const r = await resolveFolder(folder, page + advance, ctx, opts);
    if (ctx.cancelled) return { items: [], done: true, advance };
    advance += 1;
    items.push(...r.items);
    done = r.done;
  }
  return { items, done, advance };
}

const backdrops = new Map<string, Promise<string[]>>();
let activeBackdrops = 0;
const waiting: Array<() => void> = [];
const MAX_BACKDROPS = 3;
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeBackdrops >= MAX_BACKDROPS) await new Promise<void>((res) => waiting.push(res));
  activeBackdrops += 1;
  try { return await fn(); } finally {
    activeBackdrops -= 1;
    waiting.shift()?.();
  }
}
export const resetBackdrops = (): void => backdrops.clear();

/** Nombre de fonds gardés par dossier (la tuile en tire 3 par jour). */
const BACKDROP_POOL = 8;

/**
 * Chemins TMDB (« /abc.jpg ») des fonds des titres de la première page du dossier, dans l'ordre du dossier, au plus
 * BACKDROP_POOL. Au plus 3 dossiers à la fois, mis en cache par dossier pour la session. [] si rien n'est trouvé.
 */
export function folderBackdrops(folder: Folder, opts: ResolveOpts = {}): Promise<string[]> {
  let p = backdrops.get(folder.id);
  if (!p) {
    p = slot(async () => {
      try {
        const r = await resolveFolder(folder, 1, newCtx(), { ...opts, visible: (x) => x });
        const out: string[] = [];
        for (const t of r.items) {
          const b = t.backdrop_path;
          if (typeof b === 'string' && b && !out.includes(b)) out.push(b);
          if (out.length >= BACKDROP_POOL) break;
        }
        return out;
      } catch {
        return [];
      }
    });
    backdrops.set(folder.id, p);
  }
  return p;
}

/** Fond TMDB d'un titre du dossier : repli quand l'image du catalogue est cassée. '' si rien n'est trouvé. */
export async function folderBackdrop(folder: Folder, opts: ResolveOpts = {}): Promise<string> {
  const [first] = await folderBackdrops(folder, opts);
  return first ? `https://image.tmdb.org/t/p/w780${first}` : '';
}

// ---- Découvrir : filtres libres ----

export interface DiscoverSel {
  media: Media;
  /** Identifiant de genre TMDB (propre au type). */
  genre?: number | string;
  /** Début de décennie : « 1990 ». « before » : avant 1970. */
  decade?: string;
  /** Code ISO du pays d'origine. */
  country?: string;
  minRating?: number;
  /** Identifiants de fournisseurs, séparés par « | ». */
  providers?: string;
}

/** Dossier à une seule source discover construit à partir des filtres libres de la page Découvrir. */
export function buildDiscoverFolder(sel: DiscoverSel): Folder {
  const filters: SourceFilters = { voteCountGte: sel.media === 'tv' ? 50 : 100 };
  if (sel.genre) filters.withGenres = String(sel.genre);
  if (sel.decade === 'before') filters.releaseDateLte = '1969-12-31';
  else if (sel.decade && /^\d{4}$/.test(sel.decade)) {
    filters.releaseDateGte = `${sel.decade}-01-01`;
    filters.releaseDateLte = `${Number(sel.decade) + 9}-12-31`;
  }
  if (sel.country) filters.withOriginCountry = sel.country;
  if (sel.minRating) filters.voteAverageGte = sel.minRating;
  if (sel.providers) filters.withWatchProviders = sel.providers;
  return { id: 'discover', title: tr('Découvrir'), sources: [{ kind: 'DISCOVER', media: sel.media, sort: 'popularity.desc', filters }] };
}
