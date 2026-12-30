import { stopInfinite } from './infinite';
import { applyRestore } from './router';
import { filterAvailable } from './avail';
import { todayStr } from './dates';
import { auth, canAdmin, isKidProfile, isServerMode, kidSection } from '../data/auth';
import { kidGenreOk } from '../data/kid';
import { postLt, tmdb, type Json } from '../data/lt';
import { register, toItem } from './catalog';
import { IMG } from './constants';
import { detailEl, modal, toast } from './dom';
import { teardownFiche } from './fiche';
import { brand } from './fragments';
import { ICON } from './icons';
import { state } from './state';
import { observeTiles, posterCard } from './tiles';
import { mainNavHTML, topActionsHTML } from './topnav';
import { esc } from './util';
import { kindOf, looksLikeDescription, rankResults, resultKey, splitBanned, titleMatch } from './searchRank';
import { MAX_PAGES_PER_CLICK, hasMore, moreLabel, needsMore, sectionLimit } from './searchPaging';
import { homeFacts, isBannedGenre } from '../data/homeFilters';
import { getLocale, t as tr, tn } from '../i18n';
import { dialogClock, looksLikeQuote } from '@laststream/protocol/dialog';
import { playAt } from '../data/watchWith';
import { playBest } from '../player/sessionLoader';
import { supports } from './registry';
import { STUDIO_MIN_FILMS, findStudio, studioParams } from './searchStudio';
import { colsSlotHTML, describeHtml, paintExplore } from './searchExplore';
import { isTvSearch, paintSuggest, sideLayout, tvInputAttrs, tvSearchHTML, wireTvSearch } from './searchTv';
const DEBOUNCE_MS = 300;
const RECENT_MAX = 8;
const BEST_MIN_SCORE = 60;
const RECENT_BASE = 'laststream.search.recent';
const PILLS = [['all', tr('Tout')], ['movie', tr('Films')], ['tv', tr('Séries')], ['people', tr('Personnalités')]];
const KINDS = ['movie', 'tv'];
const GROUP_TITLE: Record<string, string> = { movie: tr('Films'), tv: tr('Séries') };
const BAR_ID = '-search';

let timer: Json = null;
let seq = 0;
let session: Json = null;

const searchFieldHTML = (q: string, tv = false) =>
  '<form id="search-form" class="search-form" role="search">' +
  '<div class="search-bar"><label class="sr-only" for="search-input">' + tr('Rechercher un film, une série ou une personnalité') + '</label>' +
  '<span class="search-ico" aria-hidden="true">' + ICON.search + '</span>' +
  '<input id="search-input" class="search-input" type="search" name="q" autocomplete="off" enterkeyhint="search" placeholder="' + tr('Films, séries, personnalités…') + '" value="' + esc(q) + '"' + tvInputAttrs(tv) + '>' +
  '<button type="button" class="search-clear" data-search-clear aria-label="' + tr('Effacer la recherche') + '"' + (q ? '' : ' hidden') + '>' + ICON.close + '</button>' +
  '</div></form>';

function topbarHTML(q: string, field = true) {
  const kid = isKidProfile();
  const server = isServerMode();
  const nav = kid
    ? '<a href="#/library" data-libnav>' + tr('Mes favoris') + '</a>' + (kidSection('tv') ? '<a href="#/tv-live" data-tvlive>' + tr('TV jeunesse') + '</a>' : '')
    : mainNavHTML({ idSuffix: BAR_ID, social: server });
  return '<header class="topbar search-topbar">' + brand() +
    '<nav class="nav" aria-label="' + tr('Principale') + '">' + nav + '</nav>' +
    topActionsHTML({ kid, social: server && !kid, server, owner: canAdmin(), search: field ? searchFieldHTML(q) : '', idSuffix: BAR_ID }) + '</header>';
}

export function showSearch() {
  clearTimeout(timer);
  teardownFiche();
  stopInfinite();
  seq += 1;
  session = null;
  state.kind = 'search';
  document.title = tr('Recherche · Laststream');
  const q = state.searchQ || '';
  const side = sideLayout(); const tv = side === 'tv';
  const body = '<div class="search-body" id="search-body"></div>';
  detailEl.innerHTML = '<div class="s-a search-root' + (side ? ' is-side' : '') + (tv ? ' is-tvs' : '') + '">' + (tv && !isKidProfile() ? '' : topbarHTML(q, !side)) + // eslint-disable-line laststream/no-html-sink
    '<article class="svc-page search-page" aria-labelledby="search-title">' +
    '<h1 class="sr-only" id="search-title" tabindex="-1">' + tr('Recherche') + '</h1>' + (side ? tvSearchHTML(searchFieldHTML(q, tv), body, tv) : body) +
    '<p class="sr-only" id="search-status" role="status" aria-live="polite"></p>' +
    '</article>' + '</div>';
  const inp = input();
  const key = inp && inp.closest('.search-root')?.querySelector('[data-tvs-key]'); if (inp) { (key instanceof HTMLElement ? key : inp).focus(); run(inp.value); }
}

export function filterResults(results: Json[], kid: boolean) {
  return (results || []).filter((r: Json) => (r.media_type === 'movie' || r.media_type === 'tv') && r.poster_path &&
    (r.release_date || r.first_air_date || '9999').slice(0, 10) <= todayStr() && (!kid || kidGenreOk(r.genre_ids)));
}

const input = () => detailEl.querySelector<HTMLInputElement>('#search-input');
const bodyEl = () => detailEl.querySelector('#search-body');
const groupsEl = () => detailEl.querySelector('#srch-groups');
const isLive = (s: Json) => s.token === seq && state.kind === 'search';
const fetchPage = (q: string, page: number) => tmdb('search/multi', { query: q, include_adult: 'false', ...(page > 1 ? { page } : {}) });

async function run(raw: Json) {
  if (state.kind !== 'search') return;
  const q = String(raw || '').trim();
  if (session && session.q === q && q.length >= 2) return;
  const my = ++seq;
  stopInfinite();
  session = null;
  state.searchQ = q;
  if (q.length < 2) { paintEmpty(my); return; }
  const s: Json = { q, token: my, media: [], held: [], people: [], raw: new Map(), seen: new Set(), next: 3, total: 1, done: false, best: null, filter: 'all', shown: false, lots: freshLots(), gen: 0, loading: false, failed: null };
  session = s;
  paintLoading();
  if (looksLikeQuote(q)) s.quote = 'loading';
  let a;
  let b;
  try {
    [a, b] = await Promise.all([fetchPage(q, 1), fetchPage(q, 2).catch(() => ({ results: [] }))]);
  } catch (_) {
    if (isLive(s)) { session = null; paintError(); }
    return;
  }
  if (!isLive(s)) return;
  s.total = Math.max(1, Number(a.total_pages) || 1);
  s.done = s.total < 3;
  const first = [...(a.results || []), ...(s.total > 1 ? b.results || [] : [])];
  s.media = await ingest(s, first);
  if (!isLive(s)) return;
  releaseBanned(s);
  s.best = pickBest(s);
  saveRecent(q);
  if (wantsDescribe(s) || s.quote === 'loading') s.ai = 'loading';
  if (s.done && !s.media.length && !s.people.length && !s.ai && !s.quote) { paintNone(s); return; }
  paintSession(s);
  if (!s.quote) void loadStudio(s);
  const described: Promise<Json[]> = s.ai ? loadDescribe(s) : Promise.resolve([]);
  if (s.quote === 'loading') void described.then((items) => loadQuote(s, items));
}

const STUDIO_FIRST_PAGES = 2;

async function studioNext(st: Json) {
  const page = st.page + 1;
  const json = await tmdb('discover/movie', studioParams(st.ids, page));
  st.page = page;
  st.done = page >= Math.min(Number(json.total_pages) || 1, 500);
  const fresh = (json.results || []).filter((r: Json) => r && r.id != null && !st.seen.has(r.id) && st.seen.add(r.id)).map((r: Json) => ({ ...r, media_type: 'movie' }));
  const items = await filterAvailable(filterResults(fresh, isKidProfile()).map((r: Json) => register(toItem(r, 'movie'))));
  st.items.push(...items.filter((it) => !isBannedGenre(it)));
}

async function loadStudio(s: Json) {
  let st = null;
  try {
    if (!(await supports('with_companies'))) return;
    const found = await findStudio(s.q, tmdb);
    if (!found || !isLive(s)) return;
    st = { ...found, items: [], seen: new Set(), page: 0, done: false, lots: 0, loading: false, failed: false };
    for (let i = 0; i < STUDIO_FIRST_PAGES && !st.done; i += 1) await studioNext(st);
  } catch (_) {
    return;
  }
  if (!isLive(s) || st.items.length < STUDIO_MIN_FILMS) return;
  s.studio = st;
  const slot = detailEl.querySelector('#srch-studio');
  if (!slot) { if (s.ai !== 'loading') paintSession(s); return; }
  slot.innerHTML = studioHtml(s); // eslint-disable-line laststream/no-html-sink
  observeTiles(slot);
}

const studioLimit = (s: Json) => sectionLimit('movie', s.filter, s.studio.lots);

function studioHtml(s: Json) {
  const st = s.studio;
  if (!st || (s.filter !== 'all' && s.filter !== 'movie')) return '';
  const limit = studioLimit(s);
  let more = '';
  if (hasMore(st.items.length, limit, st.done)) {
    const label = st.loading ? tr('Chargement…') : st.failed ? tr('Réessayer') : moreLabel(st.items.length, limit, st.done);
    more = '<div class="srch-more" data-nav><button type="button" class="btn btn-ghost srch-more-btn" data-studio-more' +
      (st.loading ? ' aria-disabled="true" aria-busy="true"' : '') + '>' + esc(label) + '</button></div>';
  }
  return '<section class="srch-group srch-studio" aria-labelledby="srch-h-studio">' +
    '<h2 class="row-title" id="srch-h-studio">' + esc(tr('Films {studio}', { studio: st.name })) + '</h2>' +
    '<p class="srch-ai-note">' + esc(tr('Tous les films produits par les studios {studio}, les plus regardés d’abord.', { studio: st.name })) + '</p>' +
    '<div class="srch-grid" id="srch-grid-studio" data-nav>' + st.items.slice(0, limit).map((it: Json) => posterCard(it)).join('') + '</div>' + more + '</section>';
}

async function showMoreStudio(keyboard: boolean) {
  const s = session;
  const st = s && s.studio;
  if (!st || st.loading || !isLive(s)) return;
  st.failed = false;
  const prev = Math.min(st.items.length, studioLimit(s));
  const next = sectionLimit('movie', s.filter, st.lots + 1);
  const slot = () => detailEl.querySelector<HTMLElement>('#srch-studio')!;
  if (needsMore(st.items.length, next, st.done)) {
    st.loading = true;
    if (slot()) slot().innerHTML = studioHtml(s); // eslint-disable-line laststream/no-html-sink
    try {
      for (let i = 0; i < MAX_PAGES_PER_CLICK && needsMore(st.items.length, next, st.done); i += 1) await studioNext(st);
    } catch (_) {
      st.failed = true;
    }
    st.loading = false;
    if (!isLive(s) || s.studio !== st) return;
  }
  if (!st.failed) st.lots += 1;
  const el = slot();
  if (!el) return;
  el.innerHTML = studioHtml(s); // eslint-disable-line laststream/no-html-sink
  observeTiles(el);
  const fresh = el.querySelector('#srch-grid-studio') && el.querySelector('#srch-grid-studio')!.children[prev];
  const target = (fresh && (fresh.matches('[tabindex], button, a[href]') ? fresh : fresh.querySelector('[tabindex], button, a[href]'))) || el.querySelector('[data-studio-more]');
  if (target) (target as HTMLElement).focus({ preventScroll: !keyboard });
}

const TITLE_HIT_SCORE = 60;
const DESCRIBE_FALLBACK_WORDS = 3;

function wantsDescribe(s: Json) {
  if (s.forceAi) return true;
  const none = s.done && !s.media.length && !s.people.length;
  if (!looksLikeDescription(s.q) && !(none && s.q.split(/\s+/).length >= DESCRIBE_FALLBACK_WORDS)) return false;
  return !s.media.slice(0, 5).some((it: Json) => titleMatch(s.raw.get(it.key), s.q) >= TITLE_HIT_SCORE);
}

const aiSlot = () => detailEl.querySelector<HTMLElement>('#srch-ai')!;

function aiLoadingHtml() {
  return '<section class="srch-ai" aria-busy="true" aria-labelledby="srch-ai-h">' +
    '<div class="srch-ai-head"><span class="srch-ai-badge" aria-hidden="true">✦ ' + tr('IA') + '</span>' +
    '<h2 class="row-title" id="srch-ai-h">' + tr('Je cherche d’après ta description…') + '</h2></div>' +
    '<p class="srch-ai-note">' + tr('Quelques secondes, l’IA lit ta phrase et retrouve les titres qui correspondent.') + '</p>' +
    '<div class="srch-grid">' + Array.from({ length: 6 }, () => '<span class="sk sk-card"></span>').join('') + '</div></section>';
}

function aiErrorHtml(code: Json) {
  const quota = code === 'ai_quota';
  return '<section class="srch-ai srch-ai-fail" role="alert" aria-labelledby="srch-ai-h">' +
    '<div class="srch-ai-head"><span class="srch-ai-badge" aria-hidden="true">✦ ' + tr('IA') + '</span>' +
    '<h2 class="row-title" id="srch-ai-h">' + (quota ? tr('Recherche par description en pause pour aujourd’hui') : tr('La recherche par description n’a pas répondu')) + '</h2></div>' +
    '<p class="srch-ai-note">' + (quota ? tr('Le quota du jour est atteint. Réessaie demain, ou cherche par titre.') : tr('Réessaie dans un instant.')) + '</p>' +
    (quota ? '' : '<div data-nav><button type="button" class="btn btn-ghost srch-ai-retry" data-ai-retry>' + tr('Réessayer') + '</button></div>') +
    '</section>';
}

function aiOfferHtml() {
  return '<div class="srch-ai-offer" data-nav><button type="button" class="btn btn-ghost srch-ai-offer-btn" data-ai-force>' +
    '<span class="srch-ai-badge" aria-hidden="true">✦ ' + tr('IA') + '</span>' + tr('Chercher d’après cette description') + '</button></div>';
}

const DESCRIBE_OFFER_WORDS = 3;
const offersDescribe = (s: Json) => !s.ai && s.q.split(/\s+/).length >= DESCRIBE_OFFER_WORDS;

const aiHtml = (s: Json) =>
  s.ai === 'loading' ? aiLoadingHtml()
    : s.ai === 'error' ? aiErrorHtml(s.aiError)
      : Array.isArray(s.ai) && s.ai.length ? s.aiHtml
        : offersDescribe(s) ? aiOfferHtml() : '';

async function loadDescribe(s: Json) {
  let items = [];
  let failed: Json = null;
  try {
    items = await describeItems(s.q, (raws: Json[]) => filterAvailable(filterResults(raws, isKidProfile()).filter((r: Json) => !isBannedGenre(homeFacts(r))).map((r: Json) => register(toItem(r, r.media_type)))));
    if (isLive(s)) s.aiHtml = items.length ? describeHtml(items) : '';
  } catch (e) {
    items = [];
    failed = (e && (e as Json).code) || 'error';
  }
  if (!isLive(s)) return items;
  s.ai = failed ? 'error' : items;
  s.aiError = failed;
  if (!failed && !items.length && s.done && !s.media.length && !s.people.length && !s.quote && !s.studio) { paintNone(s); return items; }
  if (!aiSlot()) { paintSession(s); return items; }
  // eslint-disable-next-line laststream/no-html-sink
  aiSlot().innerHTML = aiHtml(s);
  observeTiles(aiSlot());
  if (items.length) setStatus(tn(items.length, '{n} titre trouvé d’après ta description', '{n} titres trouvés d’après ta description'));
  else if (failed) setStatus(tr('La recherche par description n’a pas répondu'));
  return items;
}

function startDescribe(s: Json) {
  s.ai = 'loading';
  s.aiError = null;
  const slot = aiSlot();
  if (slot) slot.innerHTML = aiLoadingHtml(); // eslint-disable-line laststream/no-html-sink
  else paintSession(s);
  return loadDescribe(s);
}

async function ingest(s: Json, raws: Json[]) {
  const kid = isKidProfile();
  const fresh = [];
  for (const r of raws || []) {
    if (!r || r.id == null) continue;
    const k = resultKey(r);
    if (s.seen.has(k)) continue;
    s.seen.add(k);
    s.raw.set(k, r);
    fresh.push(r);
  }
  const ranked = rankResults(fresh, s.q, { today: todayStr() });
  if (!kid) s.people.push(...ranked.filter((r) => kindOf(r) === 'person'));
  const media = filterResults(ranked, kid);
  const { keep, banned } = splitBanned(await filterAvailable(media.map((r: Json) => register(toItem(r, r.media_type)))), (it) => isBannedGenre(it));
  s.held.push(...banned);
  return keep;
}

function releaseBanned(s: Json) {
  if (!s.done || !s.held.length) return [];
  const tail = s.held;
  s.held = [];
  s.media.push(...tail);
  return tail;
}

function pickBest(s: Json) {
  const first = s.media[0];
  if (!first || !first.backdropPath || isBannedGenre(first)) return null;
  const raw = s.raw.get(first.key);
  return raw && titleMatch(raw, s.q) >= BEST_MIN_SCORE ? first : null;
}

async function fetchNext(s: Json) {
  if (s.done || !isLive(s)) return false;
  const page = s.next;
  s.next += 1;
  let json;
  try {
    json = await fetchPage(s.q, page);
  } catch (e) {
    s.next = page;
    throw e;
  }
  if (!isLive(s)) return false;
  s.total = Number(json.total_pages) || s.total;
  const items = await ingest(s, json.results);
  if (!isLive(s)) return false;
  s.media.push(...items);
  s.done = s.next > s.total;
  releaseBanned(s);
  if (s.done && !s.media.length && !s.people.length) { paintNone(s); return false; }
  return true;
}

const inFilter = (it: Json, f: string) => f === 'all' || (f === 'movie' && it.type === 'movie') || (f === 'tv' && it.type === 'tv');
const visibleInGrid = (s: Json, it: Json) => inFilter(it, s.filter) && !(s.filter === 'all' && s.best && it.key === s.best.key);
const gridItems = (s: Json) => s.media.filter((it: Json) => visibleInGrid(s, it));
const freshLots = () => ({ movie: 0, tv: 0, people: 0 });
const sectionItems = (s: Json, kind: string) => (kind === 'people' ? s.people : gridItems(s).filter((it: Json) => it.type === kind));
const limitOf = (s: Json, kind: string) => sectionLimit(kind, s.filter, s.lots[kind]);
const countText = (s: Json, n: number) => String(n) + (s.done ? '' : '+');

function counts(s: Json): Record<string, Json> {
  const movie = s.media.filter((it: Json) => it.type === 'movie').length;
  return { all: s.media.length + s.people.length, movie, tv: s.media.length - movie, people: s.people.length };
}

const statusText = (s: Json) => {
  const n = s.media.length + s.people.length;
  return n ? (s.done ? '' : tr('Au moins') + ' ') + tn(n, '{n} résultat', '{n} résultats') + ' ' + tr('pour « {q} »', { q: s.q }) : tr('Aucun résultat pour « {q} »', { q: s.q });
};

function setStatus(text: string) {
  const el = detailEl.querySelector('#search-status');
  if (el) el.textContent = text;
}

const DESCRIBE_TIMEOUT_MS = 25_000;
const LANGUAGE = /^[a-z]{2,3}(-[A-Z]{2})?$/;

const languageOf = () => {
  const code = getLocale();
  return LANGUAGE.test(code) ? code : 'en';
};

async function describeItems(query: string, prepare: Json) {
  const json = await postLt('describe', { query, language: languageOf() }, { timeoutMs: DESCRIBE_TIMEOUT_MS });
  return prepare(Array.isArray(json && json.items) ? json.items : []);
}

const QUOTE_TIMEOUT_MS = 30_000;
const QUOTE_LEAD_SEC = 3;

const QUOTE_CANDIDATES = 4;

async function loadQuote(s: Json, described: Json[] = []) {
  let found = null;
  try {
    const candidates = described.filter((it) => it.type === 'movie').slice(0, QUOTE_CANDIDATES).map((it) => ({ id: Number(String(it.key).split(':')[1]), type: 'movie' })).filter((c) => Number.isInteger(c.id) && c.id > 0);
    const json = await postLt('quote', { query: s.q, language: languageOf(), candidates }, { timeoutMs: QUOTE_TIMEOUT_MS });
    const raw = json && json.item;
    if (raw && raw.id != null && !(isKidProfile() && !filterResults([raw], true).length)) {
      const [it] = await filterAvailable([register(toItem(raw, raw.media_type))]);
      if (it && !isBannedGenre(it)) found = { it, imdb: json.imdb || '', season: json.season ?? null, episode: json.episode ?? null, at: typeof json.at === 'number' ? json.at : null, line: json.line || '', character: json.character || '' };
    }
  } catch (_) {
    found = null;
  }
  if (!isLive(s)) return;
  s.quote = found;
  if (!found && s.shown && s.done && !s.media.length && !s.people.length && !(Array.isArray(s.ai) && s.ai.length) && s.ai !== 'loading' && !s.studio) { paintNone(s); return; }
  const slot = detailEl.querySelector('#srch-quote');
  // eslint-disable-next-line laststream/no-html-sink
  if (slot) slot.innerHTML = quoteHtml(s);
}

function quoteLoadingHtml() {
  return '<section class="srch-ai" aria-busy="true" aria-labelledby="srch-quote-h">' +
    '<div class="srch-ai-head"><span class="srch-ai-badge" aria-hidden="true">❝ ' + tr('Réplique') + '</span>' +
    '<h2 class="row-title" id="srch-quote-h">' + tr('Je cherche qui dit ça…') + '</h2></div>' +
    '<ul class="srch-ai-list"><li><span class="sk srch-ai-sk"></span></li></ul></section>';
}

function quoteHtml(s: Json) {
  if (s.quote === 'loading') return quoteLoadingHtml();
  const qd = s.quote;
  if (!qd || typeof qd !== 'object') return '';
  const it = qd.it;
  const ep = qd.season != null && qd.episode != null ? tr('S{s} É{e}', { s: qd.season, e: qd.episode }) : '';
  const meta = [it.type === 'tv' ? tr('Série') : tr('Film'), it.year, ep, qd.at != null ? dialogClock(qd.at) : ''].filter(Boolean).join(' · ');
  const poster = it.poster || '';
  const canPlay = it.type === 'movie' || ep !== '';
  const play = canPlay ? '<button type="button" class="btn btn-primary srch-quote-play" data-quote-play>' + ICON.play + esc(qd.at != null ? tr('Lire à {time}', { time: dialogClock(qd.at) }) : ep ? tr('Lire l’épisode') : tr('Lire le film')) + '</button>' : '';
  return '<section class="srch-ai srch-quote" aria-labelledby="srch-quote-h">' +
    '<div class="srch-ai-head"><span class="srch-ai-badge" aria-hidden="true">❝ ' + tr('Réplique') + '</span>' +
    '<h2 class="row-title" id="srch-quote-h">' + (qd.at != null ? tr('Retrouvée au bon moment') : tr('Dite dans')) + '</h2></div>' +
    '<div class="srch-ai-item srch-quote-card">' +
    '<span class="srch-ai-poster' + (poster ? '' : ' no-img') + '">' + (poster ? '<img src="' + esc(poster) + '" alt="" loading="lazy" decoding="async">' : '') + '</span>' +
    '<span class="srch-ai-text"><span class="srch-ai-name">' + esc(it.name) + '</span>' +
    '<span class="srch-ai-meta">' + esc(meta) + '</span>' +
    (qd.line ? '<span class="srch-quote-line">« ' + esc(qd.line) + ' »' + (qd.character ? ' <span class="srch-ai-why">— ' + esc(qd.character) + '</span>' : '') + '</span>' : '') +
    '<span class="srch-quote-acts" data-nav>' + play + '<button type="button" class="btn btn-ghost" data-open="' + esc(it.key) + '">' + ICON.info + tr('Plus d’infos') + '</button></span>' +
    '</span></div></section>';
}

function playQuote(opener: HTMLElement | null) {
  const qd = session && session.quote;
  if (!qd || typeof qd !== 'object') return;
  const it = qd.it;
  const tmdbId = Number(String(it.key).split(':')[1]);
  const start = qd.at != null ? Math.max(0, qd.at - QUOTE_LEAD_SEC) : 0;
  const launch = (request: Json, op: Json, opts: Json) => Promise.resolve(playBest(request, op, qd.at != null ? opts : { resume: 'ask' }));
  playAt({ launch, toast }, { type: it.type === 'tv' ? 'series' : 'movie', tmdbId, title: it.name, imdbId: qd.imdb || undefined, season: qd.season ?? undefined, episode: qd.episode ?? undefined }, start, opener);
}

function emptyMsg(s: Json) {
  if (!s.done || (s.filter === 'all' && s.best)) return '';
  const what = s.filter === 'movie' ? 'film' : s.filter === 'tv' ? tr('série') : tr('film ni série');
  return '<p class="row-msg" data-empty>' + tr('Aucun {what} pour cette recherche.', { what }) + '</p>';
}

function groupHtml(kind: string, inner: string, s: Json) {
  return '<section class="srch-group" id="srch-sec-' + kind + '" aria-labelledby="srch-h-' + kind + '">' +
    '<h2 class="row-title" id="srch-h-' + kind + '">' + GROUP_TITLE[kind] + '</h2>' +
    '<div class="srch-grid" id="srch-grid-' + kind + '" data-nav>' + inner + '</div>' + moreHtml(s, kind) + '</section>';
}

function moreHtml(s: Json, kind: string) {
  const loaded = sectionItems(s, kind).length;
  const limit = limitOf(s, kind);
  if (!hasMore(loaded, limit, s.done)) return '';
  const busy = s.loading;
  const label = busy ? tr('Chargement…') : s.failed === kind ? tr('Réessayer') : moreLabel(loaded, limit, s.done);
  return '<div class="srch-more" data-nav><button type="button" class="btn btn-ghost srch-more-btn" data-more="' + kind + '"' +
    (busy ? ' aria-disabled="true" aria-busy="true"' : '') + '>' + esc(label) + '</button></div>';
}

function filtersHtml(s: Json) {
  const c = counts(s);
  return PILLS.filter(([f]) => !(f === 'people' && isKidProfile())).map(([f, label]) =>
    '<button type="button" class="pill" data-filter="' + f + '" aria-pressed="' + (s.filter === f) + '">' + label +
    ' <span class="srch-n" data-count="' + f + '">' + countText(s, c[f]) + '</span></button>').join('');
}

function bestHtml(it: Json) {
  const meta = [it.type === 'tv' ? tr('Série') : tr('Film'), it.year, it.vote ? '★ ' + it.vote : ''].filter(Boolean);
  return '<section class="srch-best" data-nav aria-label="' + tr('Meilleur résultat') + '">' +
    '<div class="srch-best-media"><img src="' + esc(IMG('w780', it.backdropPath)) + '" alt="" decoding="async"></div>' +
    '<div class="srch-best-info"><span class="eyebrow">' + tr('Meilleur résultat') + '</span>' +
    '<h2 class="srch-best-title">' + esc(it.name) + '</h2>' +
    '<p class="meta">' + meta.map((x) => '<span>' + esc(x) + '</span>').join('<span aria-hidden="true">·</span>') + '</p>' +
    (it.overview ? '<p class="srch-best-desc">' + esc(it.overview) + '</p>' : '') +
    '<button type="button" class="btn btn-primary srch-best-btn" data-open="' + esc(it.key) + '">' + ICON.info + tr('Plus d’infos') + '</button>' +
    '</div></section>';
}

function personHtml(p: Json) {
  const name = p.name || tr('Sans nom');
  const known = (p.known_for || []).map((k: Json) => k.title || k.name).filter(Boolean).slice(0, 2);
  const photo = IMG('w185', p.profile_path);
  const ini = name.split(' ').map((w: string) => Array.from(w)[0] || '').slice(0, 2).join('');
  return '<li><a class="cast" href="#/person/' + esc(p.id) + '" data-person="' + esc(p.id) + '"' +
    ' aria-label="' + esc(name) + (known.length ? tr(', connu pour {v}', { v: esc(known.join(', ')) }) : '') + '">' +
    '<span class="cast-ph' + (photo ? '' : ' no-img') + '">' + (photo ? '<img src="' + esc(photo) + '" alt="" loading="lazy" decoding="async">' : '') +
    '<span class="cast-ini" aria-hidden="true">' + esc(ini) + '</span></span>' +
    '<span class="cast-name">' + esc(name) + '</span>' +
    (known.length ? '<span class="cast-role">' + tr('Connu pour {v}', { v: esc(known.join(', ')) }) + '</span>' : '') + '</a></li>';
}

function peopleHtml(s: Json) {
  if (isKidProfile() || (s.filter !== 'all' && s.filter !== 'people')) return '';
  if (!s.people.length && (s.filter === 'all' || s.done)) return s.filter === 'people' ? '<p class="row-msg" data-empty>' + tr('Aucune personnalité pour cette recherche.') + '</p>' : '';
  return '<section class="srch-people row-section" id="srch-people" aria-labelledby="srch-people-h"><h2 class="row-title" id="srch-people-h">' + tr('Personnalités') + '</h2>' +
    '<ul class="cast-row srch-cast" data-nav>' + s.people.slice(0, limitOf(s, 'people')).map(personHtml).join('') + '</ul>' + moreHtml(s, 'people') + '</section>';
}

function topHtml(s: Json) {
  return (s.best && s.filter === 'all' ? bestHtml(s.best) : '') +
    '<div class="pills srch-filters" role="group" aria-label="' + tr('Filtrer les résultats') + '" data-nav>' + filtersHtml(s) + '</div>';
}

function groupsHtml(s: Json) {
  const kinds = s.filter === 'all' ? KINDS : KINDS.filter((k) => k === s.filter);
  let h = '';
  for (const k of kinds) {
    const list = sectionItems(s, k);
    if (list.length) h += groupHtml(k, list.slice(0, limitOf(s, k)).map((it: Json) => posterCard(it)).join(''), s);
    else if (s.filter !== 'all' || !s.done) h += groupHtml(k, emptyMsg(s), s);
  }
  if (s.filter === 'all' && s.done && !gridItems(s).length) h += emptyMsg(s);
  return colsSlotHTML(s.q, s.filter) + '<div id="srch-studio">' + studioHtml(s) + '</div>' + h + peopleHtml(s);
}

function bodyHtml(s: Json) {
  const slot = '<div class="srch-ai-slot" id="srch-quote">' + quoteHtml(s) + '</div><div class="srch-ai-slot" id="srch-ai">' + aiHtml(s) + '</div>';
  if ((s.ai || s.quote || s.studio) && s.done && !s.media.length && !s.people.length) return slot + '<div id="srch-studio">' + studioHtml(s) + '</div>';
  return slot + '<div class="srch-top" id="srch-top">' + topHtml(s) + '</div>' +
    '<div class="srch-groups" id="srch-groups">' + groupsHtml(s) + '</div>';
}

function paintSession(s: Json) {
  const body = bodyEl();
  if (!body) return;
  s.shown = true;
  body.innerHTML = bodyHtml(s); // eslint-disable-line laststream/no-html-sink
  observeTiles(body);
  setStatus(statusText(s)); paintSuggest(body.closest('.search-root'), s.q, [...s.media, ...s.people]);
  applyRestore();
}

function paintLoading() {
  const body = bodyEl();
  if (!body) return;
  body.innerHTML = '<div class="srch-skel" aria-hidden="true"><span class="sk srch-skel-best"></span><span class="sk srch-skel-pill"></span>' + // eslint-disable-line laststream/no-html-sink
    '<div class="srch-grid">' + Array.from({ length: 12 }, () => '<span class="sk sk-card"></span>').join('') + '</div></div>';
  setStatus(tr('Recherche en cours'));
}

function paintNone(s: Json) {
  const body = bodyEl();
  if (!body) return;
  body.innerHTML = '<div class="srch-none">' + // eslint-disable-line laststream/no-html-sink
    '<span class="srch-none-ico" aria-hidden="true">' + ICON.search + '</span>' +
    '<h2 class="srch-none-title">' + tr('Aucun résultat pour « {q} »', { q: esc(s.q) }) + '</h2>' +
    '<p class="srch-none-hint">' + (s.ai ? tr('Essaie de décrire autrement : l’histoire, un personnage, l’époque, le genre.') : tr('Vérifie l’orthographe ou essaie le titre original.')) + '</p>' +
    (offersDescribe(s) ? aiOfferHtml() : '') + '</div>';
  setStatus(tr('Aucun résultat pour « {q} »', { q: s.q }));
}

function paintError() {
  const body = bodyEl();
  if (!body) return;
  body.innerHTML = '<div class="state srch-error" role="alert"><p>' + tr('Recherche indisponible pour l’instant.') + '</p>' +
    '<button type="button" class="btn btn-ghost" data-search-retry>' + tr('Réessayer') + '</button></div>';
  setStatus(tr('Recherche indisponible'));
}

function paintEmpty(my: number) {
  const body = bodyEl();
  if (!body) return;
  const recent = loadRecent();
  const aside = body.closest('.search-root')?.querySelector('#srch-side-recent'); if (aside) aside.innerHTML = recent.length ? recentHtml(recent) : ''; // eslint-disable-line laststream/no-html-sink
  body.innerHTML = (recent.length && !aside ? recentHtml(recent) : '') + // eslint-disable-line laststream/no-html-sink
    '<section class="row-section srch-trend" aria-labelledby="srch-trend-h"><h2 class="row-title" id="srch-trend-h">' + tr('Tendances de la semaine') + '</h2>' +
    '<div class="row srch-row" id="srch-trend" data-nav>' + Array.from({ length: 6 }, () => '<span class="sk sk-card"></span>').join('') + '</div></section><div id="srch-explore"></div>';
  setStatus(''); paintSuggest(body.closest('.search-root'), '', []);
  loadTrending(my);
  if (!isTvSearch()) void paintExplore(body.querySelector('#srch-explore'), () => my === seq && state.kind === 'search');
}

async function loadTrending(my: number) {
  const row = detailEl.querySelector('#srch-trend');
  if (!row) return;
  try {
    const json = await tmdb('trending/all/week');
    if (my !== seq || state.kind !== 'search' || !row.isConnected) return;
    const items = await filterAvailable(filterResults(json.results, isKidProfile()).filter((r: Json) => !isBannedGenre(homeFacts(r))).map((r: Json) => register(toItem(r, r.media_type))));
    if (my !== seq || state.kind !== 'search' || !row.isConnected) return;
    row.innerHTML = items.length ? items.map((it) => posterCard(it)).join('') : '<p class="row-msg">' + tr('Rien à afficher pour le moment.') + '</p>'; // eslint-disable-line laststream/no-html-sink
    observeTiles(row);
  } catch (_) {
    const sec = row.closest<HTMLElement>('.srch-trend');
    if (sec && my === seq) sec.hidden = true;
  }
}

function recentHtml(list: Json[]) {
  return '<section class="row-section srch-recent" aria-labelledby="srch-recent-h">' +
    '<div class="srch-sec-head"><h2 class="row-title" id="srch-recent-h">' + tr('Recherches récentes') + '</h2>' +
    '<button type="button" class="link-btn" data-recent-clear>' + tr('Effacer') + '</button></div>' +
    '<div class="pills" data-nav>' + list.map((q: string) => '<button type="button" class="pill" data-recent="' + esc(q) + '">' + esc(q) + '</button>').join('') + '</div></section>';
}

function setFilter(f: string) {
  const s = session;
  if (!s || !s.shown || f === s.filter) return;
  s.filter = f;
  s.lots = freshLots();
  s.gen += 1;
  s.failed = null;
  const top = detailEl.querySelector('#srch-top');
  const wrap = groupsEl();
  if (!top || !wrap) return;
  top.innerHTML = topHtml(s); // eslint-disable-line laststream/no-html-sink
  const pressed = top.querySelector<HTMLElement>('[data-filter="' + f + '"]');
  if (pressed) pressed.focus({ preventScroll: true });
  wrap.innerHTML = groupsHtml(s); // eslint-disable-line laststream/no-html-sink
  observeTiles(wrap);
  updateCounts(s);
}

function updateCounts(s: Json) {
  const c = counts(s);
  detailEl.querySelectorAll<HTMLElement>('[data-count]').forEach((el) => { el.textContent = countText(s, c[el.dataset.count as string] ?? ''); });
}

function repaintGroups(s: Json, kind: string, prevCount: number, keyboard: boolean) {
  const wrap = groupsEl();
  if (!wrap || !isLive(s)) return;
  wrap.innerHTML = groupsHtml(s); // eslint-disable-line laststream/no-html-sink
  observeTiles(wrap);
  updateCounts(s);
  if (prevCount == null) return;
  const shown = Math.min(sectionItems(s, kind).length, limitOf(s, kind));
  setStatus(s.failed === kind ? tr('Chargement impossible, réessaie') : (GROUP_TITLE[kind] || tr('Personnalités')) + ' : ' + tn(shown, '{n} résultat affiché', '{n} résultats affichés'));
  const list = wrap.querySelector(kind === 'people' ? '#srch-people .srch-cast' : '#srch-grid-' + kind);
  const fresh = list && list.children[prevCount];
  const inside = (el: Element | null) => (el && (el.matches('button, a[href]') ? el : el.querySelector('button, a[href]'))) || null;
  const heading = wrap.querySelector(kind === 'people' ? '#srch-people-h' : '#srch-h-' + kind);
  if (heading && !heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
  const target = inside(fresh) || wrap.querySelector('[data-more="' + kind + '"]') || inside(list && list.lastElementChild) || heading ||
    detailEl.querySelector('.srch-filters [aria-pressed="true"]');
  if (target) (target as HTMLElement).focus({ preventScroll: !keyboard });
}

async function showMore(kind: string, keyboard: boolean) {
  const s = session;
  if (!s || !s.shown || s.loading || !isLive(s)) return;
  s.failed = null;
  const gen = s.gen;
  const prevCount = Math.min(sectionItems(s, kind).length, limitOf(s, kind));
  const nextLimit = sectionLimit(kind, s.filter, s.lots[kind] + 1);
  if (needsMore(sectionItems(s, kind).length, nextLimit, s.done)) {
    s.loading = true;
    const btn = detailEl.querySelector('[data-more="' + kind + '"]');
    if (btn) { btn.setAttribute('aria-disabled', 'true'); btn.setAttribute('aria-busy', 'true'); btn.textContent = tr('Chargement…'); }
    try {
      for (let i = 0; i < MAX_PAGES_PER_CLICK && needsMore(sectionItems(s, kind).length, nextLimit, s.done); i += 1) {
        if (!(await fetchNext(s))) break;
      }
    } catch (_) {
      s.failed = kind;
    }
    s.loading = false;
    if (!isLive(s)) return;
    if (s.gen !== gen) { repaintGroups(s, kind, null as unknown as number, keyboard); return; }
    if (s.failed) { repaintGroups(s, kind, prevCount, keyboard); return; }
  }
  s.lots[kind] += 1;
  repaintGroups(s, kind, prevCount, keyboard);
}

function recentKey() {
  const id = auth.profile && auth.profile.id;
  return id ? RECENT_BASE + ':' + id : RECENT_BASE;
}

function loadRecent() {
  try {
    const v = JSON.parse(localStorage.getItem(recentKey()) || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x).slice(0, RECENT_MAX) : [];
  } catch (_) {
    return [];
  }
}

function saveRecent(q: string) {
  try {
    const list = loadRecent().filter((x) => x.toLowerCase() !== q.toLowerCase());
    list.unshift(q);
    localStorage.setItem(recentKey(), JSON.stringify(list.slice(0, RECENT_MAX)));
  } catch (_) {}
}

function clearRecent() {
  try { localStorage.removeItem(recentKey()); } catch (_) {}
}

const syncClear = (el: Json) => {
  const btn = el.closest('.search-bar') && el.closest('.search-bar').querySelector('[data-search-clear]');
  if (btn) btn.hidden = !el.value;
};

function searchNow(q: string) {
  const inp = input();
  if (inp) { inp.value = q; syncClear(inp); }
  clearTimeout(timer);
  run(q);
}

detailEl.addEventListener('input', (e) => {
  const t = e.target;
  if (!(t instanceof HTMLInputElement) || t.name !== 'q' || !t.closest('#search-form')) return;
  syncClear(t);
  clearTimeout(timer);
  timer = setTimeout(() => run(t.value), DEBOUNCE_MS);
});

detailEl.addEventListener('keydown', (e) => {
  const t = e.target;
  if (!(t instanceof HTMLInputElement) || t.name !== 'q' || e.key !== 'ArrowDown' || isTvSearch()) return;
  const first = Array.from(detailEl.querySelectorAll<HTMLElement>('#search-body [data-nav] :is(button, a[href])')).find((el) => el.getClientRects().length > 0);
  if (first) { e.preventDefault(); first.focus(); }
});

wireTvSearch(detailEl, () => state.kind === 'search');

detailEl.addEventListener('submit', (e) => {
  if (e.target && (e.target as HTMLElement).id === 'search-form') { e.preventDefault(); clearTimeout(timer); run((e.target as Json).elements.q.value); }
});

detailEl.addEventListener('click', (e) => {
  const t = e.target;
  if (!(t instanceof Element)) return;
  const filter = t.closest<HTMLElement>('[data-filter]');
  if (filter && detailEl.contains(filter)) { setFilter(filter.dataset.filter as string); return; }
  const recent = t.closest<HTMLElement>('[data-recent]');
  if (recent && detailEl.contains(recent)) { searchNow(recent.dataset.recent as string); return; }
  if (t.closest('[data-recent-clear]')) {
    clearRecent();
    const sec = t.closest('.srch-recent');
    if (sec) sec.remove();
    return;
  }
  if (t.closest('[data-search-clear]')) {
    const inp = input();
    if (inp) { inp.value = ''; syncClear(inp); inp.focus(); }
    searchNow('');
    return;
  }
  const qp = t.closest<HTMLElement>('[data-quote-play]');
  if (qp && detailEl.contains(qp)) { playQuote(qp); return; }
  if (t.closest('[data-studio-more]')) { showMoreStudio(e.detail === 0); return; }
  const more = t.closest<HTMLElement>('[data-more]');
  if (more && detailEl.contains(more)) { showMore(more.dataset.more as string, e.detail === 0); return; }
  if (t.closest('[data-search-retry]')) { session = null; run(state.searchQ); }
  if (session && (t.closest('[data-ai-retry]') || t.closest('[data-ai-force]'))) { session.forceAi = true; startDescribe(session); }
});

document.addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || state.kind !== 'search' || !modal.hidden) return;
  const t = e.target;
  if (t instanceof Element && t.closest('input, textarea, select, [contenteditable]')) return;
  const inp = input();
  if (!inp) return;
  e.preventDefault();
  inp.focus();
  inp.select();
});
