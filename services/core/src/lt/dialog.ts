/*
 * Recherche dans les dialogues (LAST-1723), POST /lt/quote : « la scène où il dit "je suis ton père" » depuis la recherche
 * globale. Aucun appel à un modèle ici. Films candidats : ceux que la recherche par description de l'application a déjà
 * proposés, puis les pages Wikiquote (API MediaWiki, gratuite) qui citent la réplique, résolues par TMDB. Les sous-titres
 * OpenSubtitles de chaque film tranchent et donnent le moment exact (recherche floue partagée, @laststream/protocol/dialog).
 * Réponses en cache partagé.
 */
import { dialogQuery, normalizeDialog, parseSubtitles, searchDialog, type Cue, type DialogHit } from '@laststream/protocol/dialog';
import type { Config } from '../config/schema.js';
import { isRecord } from '../sources/http.js';
import { plainText } from './ai.js';
import { digest, getJson, LtError, ltRequest, recordAt, serviceKey, TTL, type LtContext } from './context.js';
import { tmdbFetch, tmdbGet } from './providers.js';

const OPENSUBTITLES = 'https://opensubtitles-v3.strem.io';
/** Fichiers de sous-titres acceptés : HTTPS, hôtes de l'addon OpenSubtitles de Stremio seulement. */
const SUBTITLE_HOST = /(^|\.)strem\.io$/;
const SUBTITLE_MAX_BYTES = 1536 * 1024;
const SUBTITLE_TIMEOUT_MS = 8000;
const IMDB_ID = /^tt\d{5,10}$/;
const LANGUAGE = /^[a-z]{2,3}(-[A-Z]{2})?$/;
const DEFAULT_LANGUAGE = 'fr-FR';

/** Score de la recherche floue à partir duquel la réplique est considérée retrouvée dans les sous-titres. */
const FOUND_SCORE = 0.62;

function languageOf(body: Record<string, unknown>): string {
  const lang = body.language === undefined ? DEFAULT_LANGUAGE : body.language;
  if (typeof lang !== 'string' || !LANGUAGE.test(lang)) throw new LtError(400, 'bad_request');
  return lang;
}

/** Codes OpenSubtitles (ISO 639-2) d'une langue BCP 47. */
const OS_LANGS: Record<string, readonly string[]> = {
  fr: ['fre', 'fra', 'fr'], en: ['eng', 'en'], es: ['spa', 'es', 'spn'], de: ['ger', 'deu', 'de'], it: ['ita', 'it'],
  pt: ['por', 'pob', 'pt'], nl: ['dut', 'nld', 'nl'], ja: ['jpn', 'ja'], ko: ['kor', 'ko'], zh: ['chi', 'zho', 'zh'],
  ru: ['rus', 'ru'], ar: ['ara', 'ar'], pl: ['pol', 'pl'], tr: ['tur', 'tr'], sv: ['swe', 'sv'], da: ['dan', 'da'],
};

const osCodes = (lang: string): readonly string[] => OS_LANGS[lang.slice(0, 2)] ?? [lang.slice(0, 3)];

// ---------- Sous-titres OpenSubtitles ----------

interface SubFile {
  url: string;
  lang: string;
}

/** Lecture des sous-titres qui a échoué (délai, erreur réseau, réponse refusée) : un « introuvable » n'est alors pas sûr. */
interface Trouble {
  failed: boolean;
}

/** Liste des sous-titres d'un film (`tt…`) ou d'un épisode (`tt…:s:e`) ; vide en cas d'échec (noté dans `trouble`). */
async function subtitleList(ctx: LtContext, type: 'movie' | 'series', id: string, trouble: Trouble): Promise<SubFile[]> {
  try {
    const json = await getJson(ctx, `${OPENSUBTITLES}/subtitles/${type}/${encodeURIComponent(id)}.json`, {}, SUBTITLE_TIMEOUT_MS);
    const list = isRecord(json) && Array.isArray(json.subtitles) ? json.subtitles.filter(isRecord) : [];
    return list
      .map((s) => ({ url: typeof s.url === 'string' ? s.url : '', lang: typeof s.lang === 'string' ? s.lang.toLowerCase() : '' }))
      .filter((s) => {
        try {
          const u = new URL(s.url);
          return u.protocol === 'https:' && SUBTITLE_HOST.test(u.hostname);
        } catch {
          return false;
        }
      });
  } catch {
    trouble.failed = true;
    return [];
  }
}

/** Les `perLang` premiers fichiers de chaque langue voulue, dans l'ordre des langues ; au plus `max` fichiers. */
export function pickSubFiles(list: readonly SubFile[], langs: readonly string[], max: number, perLang = 1): SubFile[] {
  const out: SubFile[] = [];
  for (const lang of langs) {
    const codes = osCodes(lang);
    for (const f of list.filter((s) => codes.includes(s.lang)).slice(0, perLang)) {
      if (out.length >= max) return out;
      if (!out.includes(f)) out.push(f);
    }
  }
  return out;
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Répliques d'un fichier de sous-titres (gzip accepté) ; vide en cas d'échec (noté dans `trouble`). */
async function subtitleCues(ctx: LtContext, file: SubFile, trouble: Trouble): Promise<Cue[]> {
  try {
    const res = await ltRequest(ctx, file.url, {}, SUBTITLE_TIMEOUT_MS, { maxBytes: SUBTITLE_MAX_BYTES });
    if (!res.ok) { trouble.failed = true; return []; }
    let bytes = res.bytes;
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = await gunzip(bytes);
    return parseSubtitles(new TextDecoder('utf-8').decode(bytes), file.url);
  } catch {
    trouble.failed = true;
    return [];
  }
}

export interface Located {
  hit: DialogHit;
  lang: string;
}

/** Deux moments à moins de cet écart (secondes) sont le même calage de la réplique dans deux fichiers. */
const SAME_TIMING_SEC = 8;
/** Fichiers lus par langue : plusieurs copies du film, pour retenir le calage le plus répandu (8 depuis le 2026-12-13 : un
 * fichier mal calé ne l’emporte plus ; clé de cache passée en v5 pour recalculer les répliques déjà vues). */
const FILES_PER_LANG = 8;

/**
 * Moment retenu parmi les correspondances de plusieurs fichiers (chaque fichier suit le calage d'une copie du film, décalé
 * d'une copie à l'autre : montage, 25 i/s contre 23,976) : le groupe de moments proches le plus nombreux, puis le meilleur
 * score ; dans ce groupe, la correspondance médiane. Null sans correspondance.
 */
export function consensusHit(found: readonly Located[]): Located | null {
  if (!found.length) return null;
  const sorted = [...found].sort((a, b) => a.hit.start - b.hit.start);
  let best: Located[] = [];
  for (const f of sorted) {
    const group = sorted.filter((g) => Math.abs(g.hit.start - f.hit.start) <= SAME_TIMING_SEC);
    const score = (l: Located[]): number => Math.max(...l.map((x) => x.hit.score));
    if (group.length > best.length || (group.length === best.length && score(group) > score(best))) best = group;
  }
  return best[Math.floor((best.length - 1) / 2)] ?? null;
}

/** Correspondance d'une des `lines` dans les sous-titres de `id` (langues dans l'ordre de `langs`), calage le plus répandu. */
interface LocateQuery {
  type: 'movie' | 'series';
  id: string;
  lines: readonly string[];
  langs: readonly string[];
  maxFiles: number;
}

async function locate(ctx: LtContext, q: LocateQuery, trouble: Trouble): Promise<Located | null> {
  const { type, id, lines, langs, maxFiles } = q;
  const files = pickSubFiles(await subtitleList(ctx, type, id, trouble), langs, maxFiles * FILES_PER_LANG, FILES_PER_LANG);
  const all = await Promise.all(files.map(async (f) => ({ f, cues: await subtitleCues(ctx, f, trouble) })));
  const found: Located[] = [];
  for (const { f, cues } of all) {
    let best: Located | null = null;
    for (const line of lines) {
      if (!line) continue;
      const [hit] = searchDialog(cues, line, { limit: 1 });
      if (hit && hit.score >= FOUND_SCORE && (!best || hit.score > best.hit.score)) best = { hit, lang: f.lang };
    }
    if (best) found.push(best);
  }
  // La langue de la réplique d'abord : un fichier d'une autre langue ne tranche que s'il est seul.
  const first = found.filter((l) => osCodes(langs[0] ?? '').includes(l.lang));
  return consensusHit(first.length ? first : found);
}

async function imdbOf(ctx: LtContext, token: string, kind: 'movie' | 'tv', id: number): Promise<string | null> {
  try {
    return await ctx.state.cache.get<string | null>(
      `tmdb:imdbid:${kind}:${id}`,
      (imdb) => (imdb === null ? TTL.tmdb : TTL.tmdbImdbId),
      async () => {
        const imdb = recordAt(await tmdbFetch(ctx, token, `${kind}/${id}/external_ids`)).imdb_id;
        return typeof imdb === 'string' && IMDB_ID.test(imdb) ? imdb : null;
      },
      { provider: 'tmdb', swr: true },
    );
  } catch {
    return null;
  }
}

// ---------- /lt/quote ----------

const QUOTE_MIN_CHARS = 3;
const QUOTE_MAX_CHARS = 200;
const TTL_QUOTE = 30 * 24 * 3600e3;
const TTL_QUOTE_UNPLACED = 24 * 3600e3;
const TTL_QUOTE_EMPTY = 6 * 3600e3;
/**
 * Pas de moment alors que des sous-titres n'ont pas pu être lus (OpenSubtitles lent ou en panne) : réponse gardée 2 minutes
 * seulement. Avant, une panne passagère donnait « Réplique introuvable » pendant 6 à 24 heures, même pour une réplique célèbre.
 */
export const TTL_QUOTE_RETRY = 2 * 60e3;
const WIKIQUOTE_TIMEOUT_MS = 6000;
/** Pages Wikiquote examinées par langue, titres essayés au plus, films vérifiés dans leurs sous-titres au plus. */
const WIKIQUOTE_PAGES = 5;
const MAX_TITLES = 4;
const MAX_VERIFIED = 4;
/** Films proposés par l'application, au plus. */
const MAX_CANDIDATES = 4;
/** Wikimedia demande un agent identifiable ; aucune donnée de l'utilisateur. */
const WIKI_HEADERS = { 'User-Agent': 'Laststream/1.0 (+https://laststream.app)', 'Api-User-Agent': 'Laststream/1.0 (+https://laststream.app)' };

interface WikiTitle {
  title: string;
  hint: 'movie' | 'tv' | null;
}

/** « Breaking Bad (série télévisée) » → titre nu et indice de type ; les pages de personnes restent filtrées par TMDB. */
export function wikiTitleOf(raw: string): WikiTitle {
  const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(raw);
  const title = (m ? m[1] : raw).trim();
  const note = (m ? m[2] : '').toLowerCase();
  const hint = /s[eé]rie|tv|t[eé]l[eé]vis|sitcom|anime/.test(note) ? 'tv' : /film|movie|filme/.test(note) ? 'movie' : null;
  return { title, hint };
}

async function wikiquoteTitles(ctx: LtContext, lang: string, text: string): Promise<WikiTitle[]> {
  const params = new URLSearchParams({ action: 'query', list: 'search', format: 'json', srnamespace: '0', srlimit: String(WIKIQUOTE_PAGES), srsearch: text });
  try {
    const json = await getJson(ctx, `https://${lang}.wikiquote.org/w/api.php?${params.toString()}`, { headers: WIKI_HEADERS }, WIKIQUOTE_TIMEOUT_MS);
    const list = recordAt(json, 'query').search;
    return Array.isArray(list) ? list.filter(isRecord).map((r) => (typeof r.title === 'string' ? wikiTitleOf(plainText(r.title)) : null)).filter((t): t is WikiTitle => t !== null && t.title !== '') : [];
  } catch {
    return [];
  }
}

/** Film ou série TMDB dont le titre (traduit ou original) est exactement celui de la page ; sinon null (page de personne…). */
async function tmdbExact(ctx: LtContext, token: string, wt: WikiTitle, lang: string): Promise<Record<string, unknown> | null> {
  const want = normalizeDialog(wt.title);
  const kinds: Array<'movie' | 'tv'> = wt.hint === 'tv' ? ['tv', 'movie'] : wt.hint === 'movie' ? ['movie', 'tv'] : ['movie', 'tv'];
  for (const kind of kinds) {
    try {
      const json = await tmdbGet(ctx, token, 'search/' + kind, { query: wt.title, include_adult: 'false', language: lang });
      const results = isRecord(json) && Array.isArray(json.results) ? json.results.filter(isRecord) : [];
      const hit = results.slice(0, 5).find((r) => [r.title, r.original_title, r.name, r.original_name].some((t) => typeof t === 'string' && normalizeDialog(t) === want));
      if (hit) return { ...hit, media_type: kind };
    } catch {
      /* TMDB indisponible pour ce titre : on passe au suivant */
    }
  }
  return null;
}

export interface QuoteResult {
  /** Résultat TMDB brut (`media_type`), à afficher comme une fiche. Absent : réplique non retrouvée. */
  item?: Record<string, unknown>;
  imdb?: string;
  /** Moment de la réplique dans les sous-titres du film (secondes), absent s'ils ne l'ont pas confirmé. */
  at?: number;
  /** Texte de la réplique tel que dans les sous-titres. */
  line?: string;
}

/**
 * Réplique citée → film (ou série) et moment, sans appel à un modèle. Corps : `query` (3 à 200 caractères),
 * `language` (défaut fr-FR), `candidates` (films déjà proposés par la recherche par description de l'application :
 * `[{ id, type: 'movie' }]`, 4 au plus), vérifiés en premier, puis les pages Wikiquote. Réponse `{}` si rien n'est
 * retrouvé. Un film n'est rendu que si ses sous-titres contiennent la réplique ; une série, si son titre est exactement celui d'une page Wikiquote qui la cite (sans épisode). Cache partagé par
 * phrase normalisée et langue : 30 jours (1 jour sans moment, 6 heures si vide).
 */
/** Durée de cache d'une réponse : courte si le moment manque parce que des sous-titres n'ont pas pu être lus. */
export function quoteTtl(r: QuoteResult, subtitlesFailed: boolean): number {
  if (r.at !== undefined) return TTL_QUOTE;
  if (subtitlesFailed) return TTL_QUOTE_RETRY;
  return r.item === undefined ? TTL_QUOTE_EMPTY : TTL_QUOTE_UNPLACED;
}

/** Films proposés par l'application (ceux de sa recherche par description, déjà faite) : 4 au plus, id TMDB entiers. */
function candidatesOf(body: Record<string, unknown>): number[] {
  const list = Array.isArray(body.candidates) ? body.candidates.filter(isRecord) : [];
  const ids = list.filter((c) => c.type === undefined || c.type === 'movie').map((c) => c.id).filter((id): id is number => typeof id === 'number' && Number.isInteger(id) && id > 0 && id < 1e9);
  return [...new Set(ids)].slice(0, MAX_CANDIDATES);
}

export async function quoteSearch(ctx: LtContext, config: Config, body: Record<string, unknown>): Promise<QuoteResult> {
  const query = typeof body.query === 'string' ? plainText(body.query) : '';
  if (query.length < QUOTE_MIN_CHARS || query.length > QUOTE_MAX_CHARS) throw new LtError(400, 'bad_request');
  const lang = languageOf(body);
  const token = serviceKey(config, 'tmdb');
  const quote = dialogQuery(query).quote;
  const norm = normalizeDialog(quote);
  if (norm.split(' ').length < 2) return {};
  const candidates = candidatesOf(body);
  const trouble: Trouble = { failed: false };
  return ctx.state.cache.get(
    `quote:${digest({ v: 5, q: norm, lang, c: candidates })}`,
    (r) => quoteTtl(r, trouble.failed),
    async () => {
      const wikiLangs = [...new Set([lang.slice(0, 2), 'en'])];
      const tried = new Set<number>();
      let verified = 0;
      /** Le film dit-il la réplique ? Ses sous-titres (langue de l'utilisateur, anglais) tranchent. */
      const verify = async (item: Record<string, unknown>): Promise<QuoteResult | null> => {
        if (typeof item.id !== 'number' || tried.has(item.id) || verified >= MAX_VERIFIED) return null;
        tried.add(item.id);
        verified += 1;
        const imdb = await imdbOf(ctx, token, 'movie', item.id);
        if (!imdb) return null;
        const found = await locate(ctx, { type: 'movie', id: imdb, lines: [quote], langs: wikiLangs, maxFiles: 2 }, trouble);
        return found ? { item, imdb, at: Math.round(found.hit.start * 10) / 10, line: found.hit.text.slice(0, 240) } : null;
      };
      // 1. Films proposés par la recherche par description de l'application (aucun appel au modèle ici).
      for (const id of candidates) {
        let detail: unknown;
        try {
          detail = await tmdbGet(ctx, token, `movie/${id}`, { language: lang });
        } catch {
          continue;
        }
        if (!isRecord(detail)) continue;
        const hit = await verify({ ...detail, media_type: 'movie' });
        if (hit) return hit;
      }
      // 2. Wikiquote : pages qui citent la réplique.
      const pages = (await Promise.all(wikiLangs.map((l) => wikiquoteTitles(ctx, l, quote)))).flat();
      const seen = new Set<string>();
      const titles = pages.filter((p) => { const k = normalizeDialog(p.title); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, MAX_TITLES);
      let series: QuoteResult | null = null;
      for (const wt of titles) {
        const item = await tmdbExact(ctx, token, wt, lang);
        if (!item || typeof item.id !== 'number') continue;
        if (item.media_type === 'tv') { series ??= { item }; continue; }
        const hit = await verify(item);
        if (hit) return hit;
      }
      return series ?? {};
    },
    { provider: 'tmdb', swr: true },
  );
}
