/* Accueil éditorialisé (LAST-1694), chargé à la demande après le premier affichage de l'accueil (hors profil enfant) :
 *  - « La sélection de la semaine » : collections à accroche écrites par l'IA chaque semaine (lt/editorial côté serveur),
 *    chacune étant une recette de recherche TMDB complétée ici par la région et filtrée comme le reste de l'accueil
 *    (déjà vus, masqués, genres bannis, films seulement en salle retirés) ;
 *  - « Sorties de la semaine » : une rangée d'affiches du lundi au dimanche (cinéma, numérique, nouvelles séries), groupées par jour.
 * Rien n'est chargé tant que l'emplacement n'approche pas de l'écran. Toute erreur laisse simplement l'emplacement vide. */
import './homeEditorial.css';
import { ltUrl } from '../data/config';
import { type Json, tmdb } from '../data/lt';
import { getRegion } from '../data/prefs';
import { requestJson } from '../data/transport';
import { keepVisible } from '../data/homeFilters';
import { isKidProfile } from '../data/auth';
import { filterAvailable } from './avail';
import { listOf, register, toItem } from './catalog';
import { addDays, isReleasedItem, releasedParams, todayStr } from './dates';
import { row } from './fragments';
import { settleBlock } from './homeGhost';
import { observeTiles, posterCard, upCard } from './tiles';
import { state } from './state';
import { esc } from './util';
import { getLocale, intlLocale, t } from '../i18n';

/** Titres par collection : au moins EDITO_MIN pour l'afficher, au plus EDITO_MAX, sur EDITO_PAGES pages TMDB au plus. */
const EDITO_MIN = 8;
const EDITO_MAX = 20;
const EDITO_PAGES = 3;
/** La génération de la semaine peut prendre une vingtaine de secondes (premier appel de la semaine pour la langue). */
const EDITO_TIMEOUT_MS = 60_000;
/** Titres par voie de la frise (cinéma, numérique, séries) dont on lit les dates de sortie dans la région. */
const LANE_MAX = 12;
/** Affiches montrées par jour avant la tuile « +N » qui déplie le jour. */
const DAY_MAX = 4;
const AHEAD = '0px 0px 1400px 0px'; // rangée prête bien avant d'arriver à l'écran
const AVAIL_TYPES = 'flatrate|free|ads|rent|buy';

/** Collection de la semaine écrite par l'IA (lt/editorial). */
interface EditoCollection { id: string; title: string; pitch?: string; type: 'movie' | 'tv'; params: Record<string, string | number> }
type LaneId = 'cinema' | 'digital' | 'series';
/** Sortie de la frise : jour, voie, titre du catalogue. */
interface WeekEvent { date: string; lane: LaneId; item: Json }
interface WeekData { monday: string; events: WeekEvent[] }

/* ---------- Chargement à l'approche de l'écran ---------- */

function whenNear(el: Element, run: () => void) {
  if (!('IntersectionObserver' in window)) { run(); return; }
  const io = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    io.disconnect();
    run();
  }, { rootMargin: AHEAD });
  io.observe(el);
}

/** Pose les deux blocs dans leurs emplacements (#ed-slot, #wk-slot) de l'accueil affiché. */
export function mountHomeEditorial() {
  void renderUpcoming().finally(() => settleBlock('up'));
  if (isKidProfile()) return;
  // Emplacements posés ici plutôt que dans home.js (budget de démarrage) : après l'encart, avant « Prochainement ».
  const slot = (id: string, anchor: string, where: 'after' | 'before') => {
    let el = document.getElementById(id);
    const ref = document.getElementById(anchor);
    if (!el && ref) { el = document.createElement('div'); el.id = id; ref[where](el); }
    return el;
  };
  const ed = slot('ed-slot', 'promo-slot', 'after');
  const wk = slot('wk-slot', 'up-slot', 'before');
  if (ed) whenNear(ed, () => { void renderEditorial(ed).catch(() => undefined).finally(() => settleBlock('ed')); });
  if (wk) whenNear(wk, () => { void renderWeek(wk).catch(() => undefined).finally(() => settleBlock('wk')); });
}

/* ---------- La sélection de la semaine ---------- */

let editoJson: Promise<{ collections?: EditoCollection[] }> | null = null; // promesse de la réponse lt/editorial (une par session et par langue)
let editoLang = '';
const editoRows = new Map<string, Promise<Json[]>>(); // id de collection -> promesse des titres (avant keepVisible)

function loadEditorial() {
  const lang = getLocale();
  if (!editoJson || editoLang !== lang) {
    editoLang = lang;
    editoRows.clear();
    editoJson = Promise.resolve().then(() => requestJson<{ collections?: EditoCollection[] }>(ltUrl('editorial', { lang }), { timeoutMs: EDITO_TIMEOUT_MS })).catch(() => ({ collections: [] }));
  }
  return editoJson;
}

/** Titres d'une collection, région et sortie appliquées, films seulement en salle retirés. */
function collectionItems(col: EditoCollection): Promise<Json[]> {
  if (!editoRows.has(col.id)) {
    const p = (async () => {
      const region = getRegion().code;
      const out: Json[] = [];
      const have = new Set<string>();
      for (let page = 1; page <= EDITO_PAGES && out.length < EDITO_MAX; page++) {
        const json = await tmdb('discover/' + col.type, {
          ...col.params, ...releasedParams(col.type), watch_region: region, with_watch_monetization_types: AVAIL_TYPES, ...(page > 1 ? { page } : {}),
        }).catch(() => null);
        const fresh = (listOf(json, col.type) || []).filter((it: Json) => it.poster && isReleasedItem(it) && !have.has(it.key));
        if (!fresh.length) break;
        fresh.forEach((it: Json) => have.add(it.key));
        (await filterAvailable(fresh.map(register))).forEach((it) => out.push(it));
        if (json && json.total_pages && page >= json.total_pages) break;
      }
      return out;
    })();
    p.catch(() => editoRows.delete(col.id));
    editoRows.set(col.id, p);
  }
  return editoRows.get(col.id) as Promise<Json[]>;
}

function editoSection(col: EditoCollection, items: Json[], first: boolean) {
  const id = 'ed-' + col.id.replace(/[^a-z0-9-]/gi, '');
  return '<section class="row-section ed-section" id="' + id + '" aria-labelledby="h-' + id + '">' +
    (first ? '<p class="ed-kicker">' + t('La sélection de la semaine') + '</p>' : '') +
    '<h2 class="row-title" id="h-' + id + '">' + esc(col.title) + '</h2>' +
    (col.pitch ? '<p class="ed-pitch">' + esc(col.pitch) + '</p>' : '') +
    row(items.map((it) => posterCard(it)).join('')) + '</section>';
}

async function renderEditorial(slot: Element) {
  const json = await loadEditorial();
  const cols = Array.isArray(json && json.collections) ? (json.collections as EditoCollection[]) : [];
  const used = new Set<string>(); // un titre n'apparaît que dans une collection
  let shown = 0;
  for (const col of cols) {
    if (!slot.isConnected) return;
    if (!col || !col.id || !col.title || (col.type !== 'movie' && col.type !== 'tv') || !col.params) continue;
    let items: Json[];
    try { items = keepVisible(await collectionItems(col)); } catch (_) { continue; }
    items = items.filter((it) => !used.has(it.key)).slice(0, EDITO_MAX);
    if (items.length < EDITO_MIN || !slot.isConnected) continue;
    items.forEach((it) => used.add(it.key));
    const holder = document.createElement('div');
    // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes du serveur et de TMDB échappés par esc
    holder.innerHTML = editoSection(col, items, shown === 0);
    const el = holder.firstElementChild as Element;
    slot.append(el);
    observeTiles(el);
    shown += 1;
  }
}

/* ---------- Frise « Cette semaine » ---------- */

/** Lundi (AAAA-MM-JJ) de la semaine d'une date locale. */
export function mondayOf(iso: string) {
  const d = new Date(iso + 'T12:00:00');
  return addDays(iso, -((d.getDay() + 6) % 7));
}

/** Voies de la frise : clé, libellé du filtre, libellé de la carte. */
const LANES: ReadonlyArray<{ id: LaneId; label: () => string; badge: () => string }> = [
  { id: 'cinema', label: () => t('Au cinéma'), badge: () => t('Au cinéma') },
  { id: 'digital', label: () => t('En numérique'), badge: () => t('En numérique') },
  { id: 'series', label: () => t('Séries'), badge: () => t('Nouvelle série') },
];

/**
 * Date de sortie d'un film dans la région pour des types TMDB donnés (2-3 salle, 4 numérique), comprise dans [from, to].
 * Null si le film n'en a pas : il ne sort pas cette semaine dans la région.
 * Seule une première sortie compte : un film déjà sorti avant dans la région (même type, ou en numérique, DVD ou télé
 * pour une sortie en salle) n'est pas une nouveauté. TMDB contient des « sorties en salle » qui sont en fait des
 * diffusions télé (ex. un film de 2023 noté « Au cinéma » le jour de son passage sur W9).
 */
export function regionalRelease(...[detail, region, types, from, to]: [detail: Json, region: string, types: readonly number[], from: string, to: string]): string | null {
  const all = (detail && detail.release_dates && detail.release_dates.results) || [];
  const own = all.find((r: Json) => r.iso_3166_1 === region);
  const rows: Array<{ type: number; date: string }> = ((own && own.release_dates) || []).map((r: Json): { type: number; date: string } => ({ type: r.type, date: String(r.release_date || '').slice(0, 10) })).filter((r: { date: string }) => r.date);
  const blocking = types.some((t) => t === 2 || t === 3) ? [...types, 4, 5, 6] : types;
  const dates = rows.filter((r) => types.includes(r.type) && r.date >= from && r.date <= to).map((r) => r.date).sort();
  const first = dates[0];
  if (!first) return null;
  return rows.some((r) => blocking.includes(r.type) && r.date < first) ? null : first;
}

let weekData: WeekData | null = null; // { monday, events } de la session

/**
 * Titre lisible pour la personne : traduit par TMDB, ou déjà dans sa langue ou en anglais.
 * Écarte les sorties dont TMDB ne connaît que le titre original dans une autre langue (ex. un titre en tamoul).
 */
export function hasReadableTitle(raw: Json, lang = getLocale()) {
  const name = raw.title || raw.name || '';
  const orig = raw.original_title || raw.original_name || '';
  const ol = String(raw.original_language || '');
  const ui = String(lang || '').split('-')[0];
  return Boolean(name) && (name !== orig || ol === ui || ol === 'en');
}
/** Résultats TMDB bruts gardés : avec une image et un titre lisible. */
const readable = (json: Json): Json[] => ((json && Array.isArray(json.results)) ? json.results : []).filter((r: Json) => (r.poster_path || r.backdrop_path) && hasReadableTitle(r));

async function movieLane(...[lane, types, from, to, region]: [lane: LaneId, types: number[], from: string, to: string, region: string]): Promise<WeekEvent[]> {
  const json = await tmdb('discover/movie', {
    'release_date.gte': from, 'release_date.lte': to, with_release_type: types.join('|'), sort_by: 'popularity.desc', include_adult: 'false',
  }).catch(() => null);
  const raw = (listOf({ results: readable(json) }, 'movie') || []).slice(0, LANE_MAX);
  // Même requête que le contrôle de disponibilité (avail.js) : réponse partagée par le cache client.
  const details = await Promise.all(raw.map((it: Json) => tmdb('movie/' + it.id, { append_to_response: 'release_dates,watch/providers' }).catch(() => null)));
  const out: WeekEvent[] = [];
  raw.forEach((it: Json, i: number) => {
    const date = regionalRelease(details[i], region, types, from, to);
    if (date) out.push({ date, lane, item: register(it) });
  });
  return out;
}

async function seriesLane(from: string, to: string, region: string): Promise<WeekEvent[]> {
  const json = await tmdb('discover/tv', {
    'first_air_date.gte': from, 'first_air_date.lte': to, sort_by: 'popularity.desc', without_genres: '10763,10764,10767',
    watch_region: region, with_watch_monetization_types: 'flatrate|free|ads',
  }).catch(() => null);
  return (listOf({ results: readable(json) }, 'tv') || []).filter((it: Json) => it.date).slice(0, LANE_MAX)
    .map((it: Json): WeekEvent => ({ date: String(it.date).slice(0, 10), lane: 'series', item: register(it) }));
}

async function loadWeek(): Promise<WeekData> {
  const monday = mondayOf(todayStr());
  if (weekData && weekData.monday === monday) return weekData;
  const sunday = addDays(monday, 6);
  const region = getRegion().code;
  const lanes = await Promise.allSettled([
    movieLane('cinema', [2, 3], monday, sunday, region),
    movieLane('digital', [4], monday, sunday, region),
    seriesLane(monday, sunday, region),
  ]);
  const seen = new Set<string>();
  const events = lanes.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])).filter((e) => {
    const k = e.lane + ':' + e.item.key;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const data = { monday, events };
  if (events.length) weekData = data; // une semaine vide (panne, réseau) sera redemandée
  return data;
}

const dayLabel = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(iso + 'T12:00:00').toLocaleDateString(intlLocale(), opts);

function weekCard(e: WeekEvent) {
  const it = e.item;
  const lane = LANES.find((l) => l.id === e.lane) as (typeof LANES)[number];
  const src = it.poster || it.backdrop;
  const label = it.name + ', ' + lane.badge() + ', ' + dayLabel(e.date, { weekday: 'long', day: 'numeric', month: 'long' });
  return '<button type="button" class="wk-card" data-open="' + esc(it.key) + '" data-tile="' + esc(it.key) + '" data-lane="' + e.lane + '" aria-label="' + esc(label) + '">' +
    '<span class="wk-media">' + (src ? '<img src="' + esc(src) + '" alt="" loading="lazy" decoding="async">' : '') +
    '<span class="wk-badge wk-' + e.lane + '" aria-hidden="true">' + esc(lane.badge()) + '</span></span>' +
    '<span class="wk-name" aria-hidden="true">' + esc(it.name) + '</span></button>';
}

/**
 * Une seule rangée d'affiches, groupées par jour : les jours sans sortie sont omis, chaque jour montre DAY_MAX affiches
 * au plus puis une tuile « +N » qui le déplie (jours dépliés dans `open`).
 */
function weekTrack(data: WeekData, filter: string, open: Set<string>) {
  const today = todayStr();
  const visible = new Set(keepVisible(data.events.map((e) => e.item)).map((it) => it.key));
  const events = data.events.filter((e) => visible.has(e.item.key) && (filter === 'all' || e.lane === filter));
  let html = '';
  for (let i = 0; i < 7; i++) {
    const day = addDays(data.monday, i);
    const list = events.filter((e) => e.date === day);
    if (!list.length) continue;
    const shown = open.has(day) ? list : list.slice(0, DAY_MAX);
    const rest = list.length - shown.length;
    const when = day === today ? t('Aujourd’hui') : dayLabel(day, { weekday: 'long' });
    const cls = 'wk-day' + (day === today ? ' is-today' : day < today ? ' is-past' : '');
    html += '<li class="' + cls + '" data-day="' + day + '"' + (day === today ? ' aria-current="date"' : '') + '>' +
      '<h3 class="wk-head"><span class="wk-dow">' + esc(when) + '</span>' +
      '<span class="wk-date">' + esc(dayLabel(day, { day: 'numeric', month: 'short' })) + '</span></h3>' +
      '<div class="wk-list">' + shown.map(weekCard).join('') +
      (rest > 0 ? '<button type="button" class="wk-more" data-wk-day="' + day + '" aria-label="' + esc(t('Voir plus') + ', ' + when) + '">' +
        '<span class="wk-more-n">+' + rest + '</span><span class="wk-more-l">' + esc(t('Voir plus')) + '</span></button>' : '') +
      '</div></li>';
  }
  return { html, count: events.length };
}

async function renderWeek(slot: Element) {
  let data: WeekData;
  try { data = await loadWeek(); } catch (_) { return; }
  if (!slot.isConnected || !data.events.length) return;
  let filter = 'all';
  const open = new Set<string>();
  const lanes = LANES.filter((l) => data.events.some((e) => e.lane === l.id));
  const pills = [{ id: 'all', label: () => t('Tout') }, ...lanes]
    .map((l) => '<button type="button" class="pill" data-wk="' + l.id + '" aria-pressed="' + (l.id === filter) + '">' + esc(l.label()) + '</button>').join('');
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes du serveur et de TMDB échappés par esc
  slot.innerHTML = '<section class="row-section wk-section" id="semaine" aria-labelledby="h-semaine">' +
    '<div class="wk-top"><h2 class="row-title" id="h-semaine">' + t('Sorties de la semaine') + '</h2>' +
    '<div class="pills wk-pills" role="group" aria-label="' + esc(t('Filtrer les sorties')) + '">' + pills + '</div></div>' +
    '<ol class="wk-track"></ol></section>';
  const track = slot.querySelector('.wk-track') as HTMLElement;
  const paint = () => {
    // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes du serveur et de TMDB échappés par esc
    track.innerHTML = weekTrack(data, filter, open).html;
    observeTiles(track);
  };
  const toToday = () => {
    // Aujourd'hui (ou le prochain jour de sortie) au début de la rangée, sans bouger la page.
    const days = [...track.querySelectorAll<HTMLElement>('.wk-day')];
    const cur = days.find((d) => !d.classList.contains('is-past'));
    track.scrollLeft = cur && cur !== days[0] ? Math.max(0, cur.offsetLeft - track.offsetLeft + 1) : 0; // +1 : le filet de séparation reste hors champ
  };
  paint();
  toToday();
  track.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-wk-day]') : null;
    if (!b) return;
    const x = track.scrollLeft;
    const day = b.dataset.wkDay as string;
    open.add(day);
    paint();
    track.scrollLeft = x;
    // Télécommande, clavier : le focus passe à la première affiche dépliée au lieu de retomber en haut de la page.
    const first = track.querySelectorAll('[data-day="' + day + '"] .wk-card')[DAY_MAX];
    if (first instanceof HTMLElement) first.focus({ preventScroll: true });
  });
  // Télécommande et clavier : gauche/droite parcourent la rangée affiche par affiche et s'arrêtent aux bouts (sans sauter
  // vers une autre partie de l'accueil) ; bas depuis les filtres arrive sur le jour courant.
  const cards = () => [...track.querySelectorAll('.wk-card, .wk-more')];
  const go = (el: Element | null | undefined) => {
    if (!(el instanceof HTMLElement)) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  };
  track.addEventListener('keydown', (e) => {
    // Mode TV : la navigation commune (ui/tvNav.ts) parcourt la rangée et centre l'affiche choisie.
    if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || document.documentElement.dataset.device === 'tv') return;
    const list = cards();
    const i = list.indexOf(document.activeElement as Element);
    if (i < 0) return;
    e.preventDefault();
    const rtl = getComputedStyle(track).direction === 'rtl';
    go(list[i + ((e.key === 'ArrowRight') !== rtl ? 1 : -1)]);
  });
  const pillBox = slot.querySelector('.wk-pills') as HTMLElement;
  pillBox.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown') return;
    e.preventDefault();
    go(track.querySelector('.wk-day:not(.is-past) .wk-card') || cards()[0]);
  });
  pillBox.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-wk]') : null;
    if (!b || b.dataset.wk === filter) return;
    filter = b.dataset.wk as string;
    slot.querySelectorAll<HTMLElement>('[data-wk]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.wk === filter)));
    paint();
    toToday();
  });
}

/* ---------- Rangée « Prochainement » (déplacée de home.js : hors du démarrage) ---------- */
async function loadUpcoming() {
  if (state.upcoming) return state.upcoming;
  // Commence après la semaine en cours : ce qui sort d'ici dimanche est déjà dans « Sorties de la semaine ».
  const from = addDays(mondayOf(todayStr()), 7);
  const [mu, md, td, ota] = await Promise.allSettled([
    tmdb('movie/upcoming'),
    tmdb('discover/movie', { 'primary_release_date.gte': from, sort_by: 'popularity.desc' }),
    tmdb('discover/tv', { 'first_air_date.gte': from, sort_by: 'popularity.desc' }),
    tmdb('tv/on_the_air'),
  ]);
  const val = (r: PromiseSettledResult<Json>): Json[] => (r.status === 'fulfilled' && r.value && r.value.results ? r.value.results : []);
  const out = new Map<string, Json>();
  const add = (...[raw, type, date, label]: [raw: Json, type: string, date: string, label?: string]) => {
    if (!raw.poster_path || !date || date < from) return;
    const c = register(toItem(raw, type));
    if (out.has(c.key)) return;
    c.upDate = date;
    c.upLabel = label || '';
    out.set(c.key, c);
  };
  val(mu).concat(val(md)).forEach((r: Json) => add(r, 'movie', r.release_date));
  val(td).forEach((r: Json) => add(r, 'tv', r.first_air_date));
  // Nouvelles saisons : séries en cours dont le prochain épisode est le 1er d'une saison à venir.
  const airing = val(ota).filter((r: Json) => r.poster_path).slice(0, 12);
  const details = await Promise.allSettled(airing.map((r: Json) => tmdb('tv/' + r.id)));
  details.forEach((d, i) => {
    if (d.status !== 'fulfilled') return;
    const n = d.value.next_episode_to_air;
    if (n && n.episode_number === 1 && n.season_number >= 2) add(airing[i], 'tv', n.air_date, t('Saison {n}', { n: n.season_number }));
  });
  state.upcoming = Array.from(out.values()).sort((a, b) => String(a.upDate).localeCompare(String(b.upDate))).slice(0, 20);
  return state.upcoming;
}

async function renderUpcoming() {
  try {
    const list = keepVisible(await loadUpcoming());
    const slot = document.getElementById('up-slot');
    if (!slot || !list.length || state.status !== 'ready') return;
    // eslint-disable-next-line laststream/no-html-sink -- gabarit local, titres échappés dans upCard
    slot.innerHTML = '<section class="row-section" id="prochainement" aria-labelledby="h-prochainement"><h2 class="row-title" id="h-prochainement">' + t('Prochainement') + '</h2>' +
      row(list.map(upCard).join('')) + '</section>';
    observeTiles(slot);
  } catch (_) { /* rangée absente */ }
}
