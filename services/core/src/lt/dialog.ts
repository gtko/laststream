import { dialogQuery, normalizeDialog, parseSubtitles, searchDialog, type Cue, type DialogHit } from '@laststream/protocol/dialog';
import type { Config } from '../config/schema.js';
import { isRecord } from '../sources/http.js';
import { plainText } from './ai.js';
import { digest, getJson, LtError, ltRequest, recordAt, serviceKey, TTL, type LtContext } from './context.js';
import { tmdbFetch, tmdbGet } from './providers.js';

const OPENSUBTITLES = 'https://opensubtitles-v3.strem.io';
const SUBTITLE_HOST = /(^|\.)strem\.io$/;
const SUBTITLE_MAX_BYTES = 1536 * 1024;
const SUBTITLE_TIMEOUT_MS = 8000;
const IMDB_ID = /^tt\d{5,10}$/;
const LANGUAGE = /^[a-z]{2,3}(-[A-Z]{2})?$/;
const DEFAULT_LANGUAGE = 'fr-FR';

const FOUND_SCORE = 0.62;

function languageOf(body: Record<string, unknown>): string {
  const lang = body.language === undefined ? DEFAULT_LANGUAGE : body.language;
  if (typeof lang !== 'string' || !LANGUAGE.test(lang)) throw new LtError(400, 'bad_request');
  return lang;
}

const OS_LANGS: Record<string, readonly string[]> = {
  fr: ['fre', 'fra', 'fr'], en: ['eng', 'en'], es: ['spa', 'es', 'spn'], de: ['ger', 'deu', 'de'], it: ['ita', 'it'],
  pt: ['por', 'pob', 'pt'], nl: ['dut', 'nld', 'nl'], ja: ['jpn', 'ja'], ko: ['kor', 'ko'], zh: ['chi', 'zho', 'zh'],
  ru: ['rus', 'ru'], ar: ['ara', 'ar'], pl: ['pol', 'pl'], tr: ['tur', 'tr'], sv: ['swe', 'sv'], da: ['dan', 'da'],
};

const osCodes = (lang: string): readonly string[] => OS_LANGS[lang.slice(0, 2)] ?? [lang.slice(0, 3)];

interface SubFile {
  url: string;
  lang: string;
}

interface Trouble {
  failed: boolean;
}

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

const SAME_TIMING_SEC = 8;
const FILES_PER_LANG = 8;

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

const QUOTE_MIN_CHARS = 3;
const QUOTE_MAX_CHARS = 200;
const TTL_QUOTE = 30 * 24 * 3600e3;
const TTL_QUOTE_UNPLACED = 24 * 3600e3;
const TTL_QUOTE_EMPTY = 6 * 3600e3;
export const TTL_QUOTE_RETRY = 2 * 60e3;
const WIKIQUOTE_TIMEOUT_MS = 6000;
const WIKIQUOTE_PAGES = 5;
const MAX_TITLES = 4;
const MAX_VERIFIED = 4;
const MAX_CANDIDATES = 4;
const WIKI_HEADERS = { 'User-Agent': 'Laststream/1.0 (+https://laststream.app)', 'Api-User-Agent': 'Laststream/1.0 (+https://laststream.app)' };

interface WikiTitle {
  title: string;
  hint: 'movie' | 'tv' | null;
}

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
    }
  }
  return null;
}

export interface QuoteResult {
  item?: Record<string, unknown>;
  imdb?: string;
  at?: number;
  line?: string;
}

export function quoteTtl(r: QuoteResult, subtitlesFailed: boolean): number {
  if (r.at !== undefined) return TTL_QUOTE;
  if (subtitlesFailed) return TTL_QUOTE_RETRY;
  return r.item === undefined ? TTL_QUOTE_EMPTY : TTL_QUOTE_UNPLACED;
}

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
      const verify = async (item: Record<string, unknown>): Promise<QuoteResult | null> => {
        if (typeof item.id !== 'number' || tried.has(item.id) || verified >= MAX_VERIFIED) return null;
        tried.add(item.id);
        verified += 1;
        const imdb = await imdbOf(ctx, token, 'movie', item.id);
        if (!imdb) return null;
        const found = await locate(ctx, { type: 'movie', id: imdb, lines: [quote], langs: wikiLangs, maxFiles: 2 }, trouble);
        return found ? { item, imdb, at: Math.round(found.hit.start * 10) / 10, line: found.hit.text.slice(0, 240) } : null;
      };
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
