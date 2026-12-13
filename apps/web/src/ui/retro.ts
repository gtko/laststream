/* Rétrospective de l'année (#/retro[/année], LAST-1691) et récap mensuel (#/retro/2026-11, LAST-1699) : écrans animés
 * plein écran façon « stories », puis une page de
 * synthèse avec l'image à partager. Calcul côté client (data/retro.ts) : les lectures de l'année du serveur et, pour les
 * titres les plus regardés, les fiches TMDB (cache partagé avec la page Statistiques). Module chargé à la demande.
 * L'image partagée ne contient ni nom de profil, ni date, ni heure : l'année, des chiffres, des titres et le profil cinéphile.
 * Profil enfant : page absente (le routeur refuse la route, comme les statistiques). */
import '../styles/retro.css';
import { isKidProfile } from '../data/auth';
import { tmdb } from '../data/lt';
import { userStore } from '../data/userStore';
import { getYearPlays } from '../data/userApi';
import { DAYPARTS, WEEKDAYS, isFreshMeta, metaFromTmdb, readMetaCache, writeMetaCache } from '../data/stats';
import { bestDaypart, bestMonth, bestWeekday, clockLabel, computeRetro, personaText, playsOfYear, retroDetailTargets, retroYearFor } from '../data/retro';
import { IMG } from './constants';
import { detailEl, toast } from './dom';
import { teardownFiche } from './fiche';
import { topBar } from './fragments';
import { state } from './state.js';
import { esc } from './util';
import { t as tr, intlLocale } from '../i18n';
import type { Json } from '../data/lt';

/** Écrans ouverts de la rétrospective. */
interface Stories {
  el: HTMLElement; r: Json; count: number; index: number; timer: number; startedAt: number; remaining: number;
  paused: boolean; raf: number; back: Element | null; held?: boolean;
}

const MONTHS = [tr('janvier'), tr('février'), tr('mars'), tr('avril'), tr('mai'), tr('juin'), tr('juillet'), tr('août'), tr('septembre'), tr('octobre'), tr('novembre'), tr('décembre')];
const MONTH_LETTER = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
/** Durée d'un écran avant le suivant (ms). */
const SLIDE_MS = 7000;
/** Épisodes affichés sur l'écran « plus grosse session » ; au-delà, « +n ». */
const BINGE_CHIPS = 12;

const storage = () => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};
const int = (n: number) => Math.round(n).toLocaleString(intlLocale());
const hours = (minutes: number) => Math.round(minutes / 60);
const fmtDayLabel = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long' });
};
const fmtHM = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h ? (m ? tr('{h} h {m}', { h, m: String(m).padStart(2, '0') }) : tr('{h} h', { h })) : tr('{m} min', { m });
};
const nameOf = (t: Json) => t.name || tr('Titre sans fiche');
const poster = (path: string, cls = 'retro-poster') => (path ? '<img class="' + cls + '" src="' + esc(IMG('w342', path)) + '" alt="" loading="eager" decoding="async">' : '<span class="' + cls + ' is-blank" aria-hidden="true"></span>');
const reduceMotion = () => {
  try {
    return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  } catch {
    return false;
  }
};

let runId = 0;
/** Résultat affiché (page et écrans) : l'image à partager en est tirée. */
let current: Json = null;
/** Écrans ouverts : { el, index, timer, ... } ; null s'ils sont fermés. */
let stories: Stories | null = null;

/** « novembre 2026 » : mois et année d'un récap mensuel. */
const monthLabel = (year: number, month: number) => tr('{month} {year}', { month: MONTHS[month - 1], year });
/** Nom du mois avec une capitale (« Novembre ») : titres de la carte et du premier écran. */
const capMonth = (month: number) => MONTHS[month - 1].charAt(0).toLocaleUpperCase(intlLocale()) + MONTHS[month - 1].slice(1);

/**
 * Ouvre la rétrospective de `year` (par défaut celle de la saison : voir retroYearFor) pour le profil actif ; avec
 * `month` (1 à 12), le récap de ce mois-là.
 */
export function showRetro(year?: number | string, month?: number | string) {
  if (isKidProfile()) return undefined;
  teardownFiche();
  closeStories();
  state.kind = 'retro';
  const y = Number(year) || retroYearFor(Date.now());
  const m = Number(month) >= 1 && Number(month) <= 12 ? Number(month) : null;
  document.title = m ? tr('Récap de {period} · Laststream', { period: monthLabel(y, m) }) : tr('Rétrospective {year} · Laststream', { year: y });
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes dynamiques (noms, genres, profil) échappés par esc
  detailEl.innerHTML = topBar(false) +
    '<article class="svc-page retro-page" aria-labelledby="retro-title">' +
    '<header class="retro-head"><p class="svc-eyebrow">' + (m ? tr('Récap du mois') : tr('Rétrospective')) + '</p>' +
    '<h1 class="retro-title" id="retro-title" tabindex="-1">' + (m ? esc(tr('Ton mois de {period}', { period: monthLabel(y, m) })) : tr('Ton année {year}', { year: y })) + '</h1></header>' +
    '<div class="retro-body" id="retro-body" aria-live="polite"><p class="row-msg">' + (m ? tr('On rembobine ton mois…') : tr('On rembobine ton année…')) + '</p></div></article>';
  detailEl.querySelector<HTMLElement>('#retro-title')?.focus({ preventScroll: true });
  return load(y, m);
}

/**
 * Calcule la rétrospective (`month` : récap mensuel) du profil actif, sans rien afficher : la carte de l'accueil
 * (ui/recapCard.js) s'en sert. Lève si l'historique ne peut pas être lu.
 */
export async function computeFor(year: number, month: number | null = null) {
  const profile = userStore.currentProfile();
  const items = (await getYearPlays(profile.id, year)).items;
  const plays = playsOfYear(items, year, month ?? undefined);
  const metas = await loadMetas(plays);
  return computeRetro({ plays, metas, year, month });
}

/** Démontage (navigation ailleurs) : écrans fermés, calcul en cours abandonné. */
export function teardownRetro() {
  runId++;
  closeStories();
}

async function load(year: number, month: number | null) {
  const mine = ++runId;
  const profile = userStore.currentProfile();
  let r;
  try {
    r = await computeFor(year, month);
  } catch {
    if (mine === runId) paintError(year, month);
    return;
  }
  if (mine !== runId || state.kind !== 'retro') return;
  current = r;
  current.who = profile.name || '';
  paintPage(current);
  if (!current.empty) openStories(current);
}

/** Fiches TMDB des titres les plus regardés : cache des statistiques (avec affiche), sinon TMDB, 8 appels à la fois. */
async function loadMetas(plays: Json[]) {
  const cache = readMetaCache(storage());
  const now = Date.now();
  const metas = new Map();
  const missing: Json[] = [];
  for (const t of retroDetailTargets(plays)) {
    const hit = cache.get(t.key);
    if (hit && isFreshMeta(hit, now) && typeof hit.meta.poster === 'string') metas.set(t.key, hit.meta);
    else missing.push(t);
  }
  let i = 0;
  const worker = async () => {
    while (i < missing.length) {
      const t = missing[i++];
      try {
        const raw = await tmdb(t.type + '/' + t.id, { append_to_response: 'credits' });
        const entry = { at: Date.now(), meta: metaFromTmdb(t.type, t.key, raw) };
        metas.set(t.key, entry.meta);
        cache.set(t.key, entry);
      } catch {
        // Fiche indisponible : le titre compte quand même dans les totaux, sans nom ni genre.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, missing.length) }, worker));
  if (missing.length) writeMetaCache(storage(), cache);
  return metas;
}

function paintError(year: number, month: number | null) {
  const body = detailEl.querySelector('#retro-body');
  if (!body) return;
  body.innerHTML = '<div class="retro-empty"><p class="retro-empty-t">' + tr('Rétrospective indisponible pour l’instant') + '</p>' +
    '<p>' + tr('L’historique du compte n’a pas pu être lu. Vérifie la connexion, puis réessaie.') + '</p>' +
    '<button type="button" class="btn btn-primary" data-retro-retry>' + tr('Réessayer') + '</button></div>';
  body.querySelector('[data-retro-retry]')?.addEventListener('click', () => { void showRetro(year, month ?? undefined); });
}

// ---------- Page de synthèse ----------

function paintPage(r: Json) {
  const body = detailEl.querySelector('#retro-body');
  if (!body) return;
  if (r.empty) {
    // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes dynamiques (noms, genres, profil) échappés par esc
    body.innerHTML = '<div class="retro-empty"><p class="retro-empty-t">' + (r.month ? esc(tr('Rien à rembobiner pour {period}', { period: monthLabel(r.year, r.month) })) : tr('Rien à rembobiner pour {year}', { year: r.year })) + '</p>' +
      '<p>' + (r.month
        ? tr('Le récap compte les films et les épisodes lus dans Laststream ce mois-là. Les titres seulement marqués « vu » n’y figurent pas.')
        : tr('La rétrospective compte les films et les épisodes lus dans Laststream cette année. Les titres seulement marqués « vu » n’y figurent pas.')) + '</p>' +
      '<a class="btn btn-ghost" href="#/" data-go>' + tr('Retour à l’accueil') + '</a></div>';
    return;
  }
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes dynamiques (noms, genres, profil) échappés par esc
  body.innerHTML = '<div class="retro-summary">' + summaryCard(r) +
    '<div class="retro-actions">' +
    '<button type="button" class="btn btn-primary" data-retro-play>' + tr('Revoir la rétrospective') + '</button>' +
    '<button type="button" class="btn btn-ghost" data-retro-share>' + tr('Partager l’image') + '</button>' +
    '</div>' +
    '<p class="retro-foot">' + esc(footText(r)) + '</p></div>';
  body.querySelector('[data-retro-play]')?.addEventListener('click', () => openStories(r));
  body.querySelector('[data-retro-share]')?.addEventListener('click', () => { void shareImage(r); });
}

function footText(r: Json) {
  const parts = [r.month
    ? tr('Calcul sur les films et les épisodes lus dans Laststream en {period}, à l’heure de cet appareil. Les titres marqués « vu » à la main n’y figurent pas.', { period: monthLabel(r.year, r.month) })
    : tr('Calcul sur les films et les épisodes lus dans Laststream en {year}, à l’heure de cet appareil. Les titres marqués « vu » à la main n’y figurent pas.', { year: r.year })];
  if (r.totals.estimatedShare >= 0.05) parts.push(tr('Une partie des durées est estimée.'));
  parts.push(tr('L’image partagée ne montre ni ton nom, ni tes dates, ni tes horaires.'));
  return parts.join(' ');
}

/**
 * Affiches de la carte : le film et la série de l'année d'abord, puis les suivants, trois au plus (avec affiche).
 * La première est au centre, les deux autres en éventail.
 */
function cardPicks(r: Json) {
  const pool = [r.topMovies[0], r.topSeries[0], r.topMovies[1], r.topSeries[1], r.topMovies[2], r.topSeries[2]];
  return pool.filter((t) => t && t.poster).slice(0, 3);
}

/** Libellés « film / série de l'année » ou « du mois ». */
const pickLabels = (r: Json) => (r.month ? [tr('Film du mois'), tr('Série du mois')] : [tr('Film de l’année'), tr('Série de l’année')]);

/** Chiffre vedette de la carte : les heures, ou les minutes d'une année de moins d'une heure. */
function heroTime(r: Json) {
  const m = r.totals.minutes;
  return m >= 60 ? [int(hours(m)), tr('heures devant l’écran')] : [int(m), tr('minutes devant l’écran')];
}

/** Ligne de chiffres sous les heures : films et épisodes (ceux qui existent). */
function countsLine(r: Json) {
  const parts = [];
  if (r.totals.movies) parts.push(r.totals.movies === 1 ? tr('1 film') : tr('{n} films', { n: int(r.totals.movies) }));
  if (r.totals.episodes) parts.push(r.totals.episodes === 1 ? tr('1 épisode') : tr('{n} épisodes', { n: int(r.totals.episodes) }));
  return parts.join(' · ');
}

/**
 * Carte récapitulative (page et dernier écran) : la même composition que l'image partagée, à l'échelle de la carte
 * (tailles en unités de conteneur). Année, affiches en éventail, heures, profil cinéphile, film et série de l'année.
 */
function summaryCard(r: Json) {
  const p = personaText(r.persona);
  const picks = cardPicks(r);
  const slots = ['is-c', 'is-l', 'is-r'];
  const movie = r.topMovies[0];
  const show = r.topSeries[0];
  const pick = (label: string, t: Json) => (t ? '<div><small>' + label + '</small><b>' + esc(nameOf(t)) + '</b></div>' : '');
  const label = r.month ? tr('Résumé de ton mois de {period}', { period: monthLabel(r.year, r.month) }) : tr('Résumé de ton année {year}', { year: r.year });
  return '<section class="retro-card" aria-label="' + esc(label) + '">' +
    (picks[0] ? '<div class="rc-bd" aria-hidden="true" style="background-image:url(\'' + esc(IMG('w342', picks[0].poster)) + '\')"></div>' : '') +
    '<div class="rc-in"><p class="rc-brand">' + (r.month ? 'Laststream · ' + r.year : 'Laststream') + '</p>' +
    (r.month ? '<p class="rc-year is-month">' + esc(capMonth(r.month)) + '</p>' : '<p class="rc-year">' + r.year + '</p>') +
    '<div class="rc-fan' + (picks.length ? '' : ' is-empty') + '" aria-hidden="true">' + picks.map((t, i) => poster(t.poster, 'retro-poster ' + slots[i])).join('') + '</div>' +
    '<p class="rc-hours"><strong>' + heroTime(r)[0] + '</strong><span>' + heroTime(r)[1] + '</span></p>' +
    (countsLine(r) ? '<p class="rc-counts">' + esc(countsLine(r)) + '</p>' : '') +
    '<p class="rc-persona"><span aria-hidden="true">' + p.emoji + '</span>' + esc(p.name) + '</p>' +
    (movie || show ? '<div class="rc-picks">' + pick(pickLabels(r)[0], movie) + pick(pickLabels(r)[1], show) + '</div>' : '') +
    '<p class="rc-url">laststream.app</p></div>' +
    '</section>';
}

// ---------- Carte de l'accueil (récap mensuel, ui/recapCard.js) ----------

/** Titre de la notification et de la carte : « Ton récap de novembre est prêt ». */
export function recapTitle(r: Json) {
  return tr('Ton récap de {month} est prêt', { month: MONTHS[r.month - 1] });
}

/** Ligne de chiffres : « 38 h · 4 films · 22 épisodes ». */
export function recapLine(r: Json) {
  const [v, unit] = r.totals.minutes >= 60 ? [int(hours(r.totals.minutes)), tr('h')] : [int(r.totals.minutes), tr('min')];
  return [v + ' ' + unit, countsLine(r)].filter(Boolean).join(' · ');
}

/**
 * Grande carte en tête de l'accueil : affiches en éventail, mois, heures, profil cinéphile ; toute la carte ouvre le récap.
 * `offerNotify` : bouton « Me prévenir chaque mois » (navigateur qui sait notifier, question pas encore posée).
 */
export function recapCardHTML(r: Json, ym: string, offerNotify: boolean) {
  const p = personaText(r.persona);
  const picks = cardPicks(r);
  const slots = ['is-c', 'is-l', 'is-r'];
  const [value, unit] = heroTime(r);
  return '<section class="recap-home" aria-label="' + esc(recapTitle(r)) + '">' +
    (picks[0] ? '<div class="rh-bd" aria-hidden="true" style="background-image:url(\'' + esc(IMG('w342', picks[0].poster)) + '\')"></div>' : '') +
    '<a class="rh-link" href="#/retro/' + esc(ym) + '" data-go aria-label="' + esc(tr('Voir mon récap de {month}', { month: MONTHS[r.month - 1] })) + '"></a>' +
    '<div class="rh-fan" aria-hidden="true">' + picks.map((t, i) => poster(t.poster, 'retro-poster ' + slots[i])).join('') + '</div>' +
    '<div class="rh-text">' +
    '<p class="rh-eyebrow">' + esc(tr('Ton récap de {month} est prêt', { month: MONTHS[r.month - 1] })) + '</p>' +
    '<p class="rh-hero"><strong>' + value + '</strong><span>' + unit + '</span></p>' +
    '<p class="rh-line">' + esc(countsLine(r)) + (countsLine(r) ? ' · ' : '') + '<span aria-hidden="true">' + p.emoji + '</span> ' + esc(p.name) + '</p>' +
    '<div class="rh-actions">' +
    '<a class="btn btn-primary" href="#/retro/' + esc(ym) + '" data-go>' + tr('Voir mon récap') + '</a>' +
    (offerNotify ? '<button type="button" class="btn btn-ghost" data-recap-notify>' + tr('Me prévenir chaque mois') + '</button>' : '') +
    '<p class="rh-note" data-recap-note hidden></p>' +
    '</div></div>' +
    '<button type="button" class="rh-x" data-recap-close aria-label="' + esc(tr('Masquer le récap')) + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
    '</section>';
}

// ---------- Écrans animés ----------

/** Écrans de la rétrospective, dans l'ordre ; ceux sans données sont omis. */
function buildSlides(r: Json) {
  const slides: { theme: string; html: string }[] = [];
  const add = (theme: string, html: string) => slides.push({ theme, html });
  const t = r.totals;
  const who = r.who ? esc(r.who) + ', ' : '';

  const mo = r.month;
  const big = mo ? capMonth(mo) : String(r.year);
  add('intro', '<p class="rs-eyebrow">' + (mo ? 'Laststream · ' + r.year : 'Laststream') + '</p>' +
    '<h2 class="rs-year' + (mo ? ' is-month' : '') + '" aria-label="' + esc(big) + '">' + [...big].map((c, i) => '<span style="--i:' + i + '">' + esc(c) + '</span>').join('') + '</h2>' +
    '<p class="rs-lead">' + (mo ? tr('{who}on rembobine ton mois ?', { who }) : tr('{who}on rembobine ton année ?', { who })) + '</p>');

  const days = t.minutes / 1440;
  const inMinutes = t.minutes < 60;
  add('time', '<p class="rs-kicker">' + (mo ? tr('Ce mois-ci, tu as regardé') : tr('Cette année, tu as regardé')) + '</p>' +
    '<p class="rs-huge"><span data-count="' + (inMinutes ? Math.round(t.minutes) : hours(t.minutes)) + '">0</span><small>' + (inMinutes ? tr('minutes') : tr('heures')) + '</small></p>' +
    (days >= 1 ? '<p class="rs-lead">' + tr('soit {days} jours entiers devant l’écran', { days: int(Math.floor(days)) }) + '</p>' : '') +
    '<ul class="rs-chips">' +
    (t.movies ? '<li>' + tr('{n} films', { n: int(t.movies) }) + '</li>' : '') +
    (t.episodes ? '<li>' + tr('{n} épisodes', { n: int(t.episodes) }) + '</li>' : '') +
    '<li>' + tr('{n} jours de séances', { n: int(t.days) }) + '</li></ul>');

  const bm = mo ? -1 : bestMonth(r);
  if (bm >= 0) {
    const max = Math.max(...r.months);
    add('months', '<p class="rs-kicker">' + tr('Ton mois le plus intense') + '</p>' +
      '<h2 class="rs-title">' + esc(MONTHS[bm]) + '</h2>' +
      '<p class="rs-lead">' + tr('{d} de films et de séries', { d: fmtHM(r.months[bm]) }) + '</p>' +
      '<div class="rs-months" role="img" aria-label="' + esc(tr('Heures regardées par mois')) + '">' +
      r.months.map((m: Json, i: number) => '<span class="' + (i === bm ? 'is-best' : '') + '" style="--h:' + (max && m > 0 ? Math.max(0.03, m / max) : 0).toFixed(3) + ';--i:' + i + '"><i></i><b>' + MONTH_LETTER[i] + '</b></span>').join('') +
      '</div>');
  }

  if (r.genres.length) {
    add('genres', '<p class="rs-kicker">' + (mo ? tr('Ton genre du mois') : tr('Ton genre de l’année')) + '</p>' +
      '<h2 class="rs-title">' + esc(r.genres[0].name) + '</h2>' +
      '<ol class="rs-bars">' + r.genres.map((g: Json, i: number) => '<li style="--w:' + Math.max(0.04, g.share / r.genres[0].share).toFixed(3) + ';--i:' + i + '"><span>' + esc(g.name) + '</span><b>' + Math.round(g.share * 100) + ' %</b><i></i></li>').join('') + '</ol>');
  }

  if (r.topMovies.length) {
    const top = r.topMovies[0];
    add('movies', '<p class="rs-kicker">' + (mo ? tr('Tes films du mois') : tr('Tes films de l’année')) + '</p>' +
      '<div class="rs-hero">' + poster(top.poster, 'retro-poster is-big') + '<div><span class="rs-rank">1</span><h2 class="rs-name">' + esc(nameOf(top)) + '</h2>' +
      (top.year ? '<p class="rs-lead">' + top.year + '</p>' : '') + '</div></div>' +
      (r.topMovies.length > 1 ? '<ol class="rs-row" start="2">' + r.topMovies.slice(1).map((m: Json, i: number) => '<li style="--i:' + i + '">' + poster(m.poster) + '<span>' + esc(nameOf(m)) + '</span></li>').join('') + '</ol>' : ''));
  }

  if (r.topSeries.length) {
    const top = r.topSeries[0];
    add('series', '<p class="rs-kicker">' + (mo ? tr('Ta série du mois') : tr('Ta série de l’année')) + '</p>' +
      '<div class="rs-hero">' + poster(top.poster, 'retro-poster is-big') + '<div><span class="rs-rank">1</span><h2 class="rs-name">' + esc(nameOf(top)) + '</h2>' +
      '<p class="rs-lead">' + (top.count ? tr('{n} épisodes · {d}', { n: int(top.count), d: fmtHM(top.minutes) }) : fmtHM(top.minutes)) + '</p></div></div>' +
      (r.topSeries.length > 1 ? '<ol class="rs-row" start="2">' + r.topSeries.slice(1).map((m: Json, i: number) => '<li style="--i:' + i + '">' + poster(m.poster) + '<span>' + esc(nameOf(m)) + '</span></li>').join('') + '</ol>' : ''));
  }

  if (r.binge && r.binge.episodes >= 3) {
    const eps = r.binge.list || [];
    const shown = eps.slice(0, BINGE_CHIPS);
    add('binge', '<p class="rs-kicker">' + tr('Ta plus grosse session') + '</p>' +
      '<p class="rs-huge"><span data-count="' + r.binge.episodes + '">0</span><small>' + tr('épisodes') + '</small></p>' +
      '<p class="rs-lead">' + tr('de <strong>{name}</strong> en une seule journée, le {day}.', { name: esc(nameOf(r.binge)), day: esc(fmtDayLabel(r.binge.day)) }) + '</p>' +
      '<div class="rs-binge">' + poster(r.binge.poster, 'retro-poster is-big') +
      (shown.length ? '<ol class="rs-eps" aria-label="' + esc(tr('Épisodes regardés ce jour-là')) + '">' +
        shown.map((e: Json, i: number) => '<li style="--i:' + i + '">' + esc(tr('S{s} · É{e}', { s: e.season, e: e.episode })) + '</li>').join('') +
        (eps.length > shown.length ? '<li class="is-more" style="--i:' + shown.length + '">+' + (eps.length - shown.length) + '</li>' : '') +
        '</ol>' : '') +
      '</div>');
  }

  if (r.people.length) {
    add('people', '<p class="rs-kicker">' + tr('Les visages de ton année') + '</p>' +
      '<ol class="rs-people">' + r.people.map((p: Json, i: number) => '<li style="--i:' + i + '"><span class="rs-rank">' + (i + 1) + '</span><span class="rs-pname">' + esc(p.name) + '</span><span class="rs-pmeta">' + esc(fmtHM(p.minutes)) + '</span></li>').join('') + '</ol>');
  }

  const facts = [];
  if (r.recordDay) facts.push('<li style="--i:0"><span>' + tr('Ta soirée record') + '</span><strong>' + esc(fmtHM(r.recordDay.minutes)) + '</strong><em>' + esc(fmtDayLabel(r.recordDay.day)) + '</em></li>');
  if (r.lateNight) facts.push('<li style="--i:1"><span>' + tr('Ta séance la plus tardive') + '</span><strong>' + esc(clockLabel(r.lateNight.at)) + '</strong><em>' + esc(r.lateNight.name ?? '') + '</em></li>');
  const wd = bestWeekday(r);
  const dp = bestDaypart(r);
  if (wd >= 0 && dp >= 0) facts.push('<li style="--i:2"><span>' + tr('Ton créneau favori') + '</span><strong>' + esc(WEEKDAYS[wd]) + '</strong><em>' + esc(DAYPARTS[dp].toLowerCase()) + '</em></li>');
  if (facts.length) add('records', '<p class="rs-kicker">' + tr('Tes soirées records') + '</p><ul class="rs-facts">' + facts.join('') + '</ul>');

  const p = personaText(r.persona);
  add('persona', '<p class="rs-kicker">' + (mo ? tr('Ton profil du mois') : tr('Ton profil de l’année')) + '</p>' +
    '<p class="rs-emoji" aria-hidden="true">' + p.emoji + '</p>' +
    '<h2 class="rs-title">' + esc(p.name) + '</h2>' +
    '<p class="rs-lead">' + esc(p.line) + '</p>');

  add('outro', summaryCard(r) +
    '<div class="rs-actions">' +
    '<button type="button" class="btn btn-primary" data-rs-share>' + tr('Partager l’image') + '</button>' +
    '<button type="button" class="btn btn-ghost" data-rs-close>' + tr('Terminer') + '</button></div>');
  return slides;
}

function openStories(r: Json) {
  closeStories();
  const slides = buildSlides(r);
  const el = document.createElement('div');
  el.className = 'retro-stories';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', r.month ? tr('Récap de {period}', { period: monthLabel(r.year, r.month) }) : tr('Rétrospective {year}', { year: r.year }));
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes dynamiques (noms, genres, profil) échappés par esc
  el.innerHTML = '<div class="rs-bg" aria-hidden="true"><i></i><i></i><i></i></div>' +
    '<div class="rs-progress" aria-hidden="true">' + slides.map(() => '<span><i></i></span>').join('') + '</div>' +
    '<button type="button" class="rs-x" data-rs-close aria-label="' + esc(tr('Fermer')) + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
    '<div class="rs-stage">' + slides.map((s, i) => '<section class="rs-slide" data-theme="' + s.theme + '" aria-hidden="true" data-i="' + i + '"><div class="rs-inner">' + s.html + '</div></section>').join('') + '</div>' +
    '<button type="button" class="rs-nav is-prev" data-rs-prev aria-label="' + esc(tr('Écran précédent')) + '"></button>' +
    '<button type="button" class="rs-nav is-next" data-rs-next aria-label="' + esc(tr('Écran suivant')) + '"></button>';
  document.body.appendChild(el);
  document.documentElement.classList.add('retro-open');
  stories = { el, r, count: slides.length, index: -1, timer: 0, startedAt: 0, remaining: SLIDE_MS, paused: false, raf: 0, back: document.activeElement };
  el.addEventListener('click', onClick);
  el.addEventListener('pointerdown', onHold);
  el.addEventListener('pointerup', onRelease);
  el.addEventListener('pointercancel', onRelease);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('visibilitychange', onVisibility);
  go(0);
  el.querySelector<HTMLElement>('[data-rs-next]')?.focus({ preventScroll: true });
}

function closeStories() {
  if (!stories) return;
  const { el, back } = stories;
  clearTimeout(stories.timer);
  cancelAnimationFrame(stories.raf);
  document.removeEventListener('keydown', onKey, true);
  document.removeEventListener('visibilitychange', onVisibility);
  el.remove();
  document.documentElement.classList.remove('retro-open');
  stories = null;
  const target = (detailEl.querySelector('[data-retro-play]') || back) as HTMLElement | null;
  target?.focus?.({ preventScroll: true });
}

function go(i: number) {
  const s = stories;
  if (!s) return;
  if (i >= s.count) { closeStories(); return; }
  const index = Math.max(0, i);
  const slides = s.el.querySelectorAll<HTMLElement>('.rs-slide');
  const bars = s.el.querySelectorAll<HTMLElement>('.rs-progress > span');
  slides.forEach((node: HTMLElement, k: number) => {
    node.classList.toggle('is-on', k === index);
    node.classList.toggle('is-past', k < index);
    node.setAttribute('aria-hidden', k === index ? 'false' : 'true');
    node.inert = k !== index;
  });
  bars.forEach((b: HTMLElement, k: number) => {
    b.classList.toggle('is-done', k < index);
    b.classList.toggle('is-on', k === index);
  });
  s.el.dataset.theme = slides[index]?.dataset.theme || '';
  s.index = index;
  s.remaining = SLIDE_MS;
  s.paused = false;
  s.el.classList.remove('is-paused');
  runCounters(slides[index]);
  // Dernier écran : il reste affiché (boutons Partager / Terminer), sans minuterie.
  if (index === s.count - 1) { clearTimeout(s.timer); bars[index]?.classList.add('is-done'); return; }
  arm();
}

function arm() {
  const s = stories;
  if (!s) return;
  clearTimeout(s.timer);
  s.startedAt = performance.now();
  s.el.style.setProperty('--slide-ms', s.remaining + 'ms');
  const bar = s.el.querySelectorAll<HTMLElement>('.rs-progress > span')[s.index];
  if (bar) { bar.classList.remove('is-on'); void bar.offsetWidth; bar.classList.add('is-on'); }
  s.timer = window.setTimeout(() => go(s.index + 1), s.remaining);
}

function pause() {
  const s = stories;
  if (!s || s.paused || s.index === s.count - 1) return;
  clearTimeout(s.timer);
  s.remaining = Math.max(400, s.remaining - (performance.now() - s.startedAt));
  s.paused = true;
  s.el.classList.add('is-paused');
}

function resume() {
  const s = stories;
  if (!s || !s.paused) return;
  s.paused = false;
  s.el.classList.remove('is-paused');
  clearTimeout(s.timer);
  s.startedAt = performance.now();
  s.timer = window.setTimeout(() => go(s.index + 1), s.remaining);
}

/** Compteurs animés (`data-count`) de l'écran affiché : de 0 à la valeur en ~1,2 s. */
function runCounters(slide: HTMLElement | undefined) {
  if (!slide || !stories) return;
  cancelAnimationFrame(stories.raf);
  const nodes = [...slide.querySelectorAll<HTMLElement>('[data-count]')];
  if (!nodes.length) return;
  const targets = nodes.map((n) => Number(n.dataset.count) || 0);
  if (reduceMotion()) { nodes.forEach((n, k) => { n.textContent = int(targets[k]); }); return; }
  const t0 = performance.now();
  const step = (now: number) => {
    const k = Math.min(1, (now - t0) / 1200);
    const ease = 1 - Math.pow(1 - k, 3);
    nodes.forEach((n, j) => { n.textContent = int(targets[j] * ease); });
    if (k < 1 && stories) stories.raf = requestAnimationFrame(step);
  };
  stories.raf = requestAnimationFrame(step);
}

function onClick(e: Json) {
  const s = stories;
  if (!s) return;
  const target = e.target instanceof Element ? e.target : null;
  if (target?.closest('[data-rs-close]')) { closeStories(); return; }
  if (target?.closest('[data-rs-share]')) { void shareImage(s.r); return; }
  if (target?.closest('[data-rs-prev]')) { go(s.index - 1); return; }
  if (target?.closest('[data-rs-next]')) { go(s.index + 1); return; }
  if (target?.closest('button, a')) return;
  // Toucher ailleurs : tiers gauche = précédent, le reste = suivant (comme les stories). Un appui long a seulement mis en pause.
  if (s.held) { s.held = false; return; }
  const x = e.clientX / Math.max(1, window.innerWidth);
  go(x < 1 / 3 ? s.index - 1 : s.index + 1);
}

let holdTimer = 0;
function onHold(e: Json) {
  if (!stories || (e.target instanceof Element && e.target.closest('button, a'))) return;
  clearTimeout(holdTimer);
  holdTimer = window.setTimeout(() => { if (stories) { stories.held = true; pause(); } }, 250);
}
function onRelease() {
  clearTimeout(holdTimer);
  if (stories?.held) resume();
}

function onKey(e: Json) {
  const s = stories;
  if (!s) return;
  const k = e.key;
  if (k === 'Escape' || k === 'Backspace' || k === 'GoBack') { e.preventDefault(); e.stopPropagation(); closeStories(); return; }
  if (k === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); go(s.index + 1); return; }
  if (k === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); go(s.index - 1); return; }
  if (k === ' ' || k === 'MediaPlayPause') {
    if (e.target instanceof Element && e.target.closest('button') && k === ' ') return;
    e.preventDefault();
    e.stopPropagation();
    if (s.paused) resume(); else pause();
  }
}

function onVisibility() {
  if (document.hidden) pause(); else if (stories && !stories.held) resume();
}

// ---------- Image à partager ----------

/** Image à partager (voir drawShareImage) : partage du système si possible, sinon téléchargement. */
async function shareImage(r: Json) {
  let blob: Blob;
  try {
    blob = await drawShareImage(r);
  } catch {
    toast(tr('Impossible de préparer l’image.'));
    return;
  }
  const name = 'laststream-' + r.year + (r.month ? '-' + String(r.month).padStart(2, '0') : '') + '.png';
  const file = typeof File === 'function' ? new File([blob], name, { type: 'image/png' }) : null;
  try {
    if (file && navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: r.month ? tr('Mon mois de {period} sur Laststream', { period: monthLabel(r.year, r.month) }) : tr('Mon année {year} sur Laststream', { year: r.year }) });
      return;
    }
  } catch (e) {
    if (e && (e as Error).name === 'AbortError') return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  toast(tr('Image enregistrée : {name}', { name }));
}

/** Tronque `text` avec « … » pour tenir dans `max` pixels. */
function fit(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(s + '…').width > max) s = s.slice(0, -1);
  return s.trimEnd() + '…';
}

/** Coupe `text` en deux lignes au plus de `max` pixels (la seconde tronquée avec « … »). */
function wrap2(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return [text];
  const words = text.split(' ');
  let first = '';
  let i = 0;
  while (i < words.length && ctx.measureText((first ? first + ' ' : '') + words[i]).width <= max) first = (first ? first + ' ' : '') + words[i++];
  if (!first) return [fit(ctx, text, max)];
  return [first, fit(ctx, words.slice(i).join(' '), max)];
}

/**
 * Affiche TMDB pour le canevas (CORS anonyme, sinon le canevas serait « sali » et l'export refusé). `null` si elle ne
 * charge pas en 5 s : la carte dessine alors une tuile colorée à sa place.
 */
function loadPoster(path: string | undefined) {
  if (!path) return Promise.resolve(null);
  return new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    const done = (v: HTMLImageElement | null) => { clearTimeout(timer); resolve(v); };
    const timer = setTimeout(() => done(null), 5000);
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => done(img);
    img.onerror = () => done(null);
    // Paramètre propre au canevas : une copie déjà en cache sans en-têtes CORS (balise <img>) ne doit pas être réutilisée.
    img.src = IMG('w500', path) + (IMG('w500', path).includes('?') ? '&' : '?') + 'cors=1';
  });
}

/** Dessine `img` en couvrant le rectangle (recadrage centré), comme object-fit: cover. */
function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const k = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / k;
  const sh = h / k;
  ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
}

/**
 * Image 1080 × 1920 : même composition que la carte (summaryCard). Fond tiré de l'affiche principale, année, affiches en
 * éventail, heures, profil cinéphile, film et série de l'année. Ni nom de profil, ni date, ni heure.
 */
async function drawShareImage(r: Json) {
  const W = 1080;
  const H = 1920;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  const font = getComputedStyle(document.documentElement).getPropertyValue('--ff-title').trim() || 'system-ui, sans-serif';
  const f = (weight: number, size: number) => weight + ' ' + size + 'px ' + font;
  const spacing = (px: number) => { if ('letterSpacing' in ctx) ctx.letterSpacing = px + 'px'; };
  const picks = cardPicks(r);
  const imgs = await Promise.all(picks.map((t) => loadPoster(t.poster)));

  // Fond : affiche principale floue et assombrie, lueur chaude en haut à droite.
  ctx.fillStyle = '#0c0816';
  ctx.fillRect(0, 0, W, H);
  if (imgs[0]) {
    ctx.save();
    ctx.filter = 'blur(60px) saturate(1.3)';
    ctx.globalAlpha = 0.6;
    drawCover(ctx, imgs[0], -120, -120, W + 240, H + 240);
    ctx.restore();
  }
  const glow = ctx.createRadialGradient(W * 0.9, 0, 0, W * 0.9, 0, 900);
  glow.addColorStop(0, 'rgba(255,90,54,0.5)');
  glow.addColorStop(1, 'rgba(255,90,54,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  const shade = ctx.createLinearGradient(0, 0, 0, H);
  shade.addColorStop(0, 'rgba(12,8,22,0.25)');
  shade.addColorStop(0.45, 'rgba(12,8,22,0.7)');
  shade.addColorStop(0.75, 'rgba(12,8,22,0.96)');
  shade.addColorStop(1, 'rgba(12,8,22,0.98)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);

  const X = 96;
  const inner = W - X * 2;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.font = f(800, 34);
  spacing(10);
  ctx.fillText(r.month ? 'LASTSTREAM · ' + r.year : 'LASTSTREAM', X, 150);
  spacing(-8);
  ctx.fillStyle = '#fff';
  ctx.font = f(800, r.month ? 150 : 200);
  ctx.fillText(r.month ? fit(ctx, capMonth(r.month), inner) : String(r.year), X - 6, r.month ? 310 : 330);
  spacing(0);

  // Affiches en éventail : la principale au centre, les deux autres inclinées derrière.
  const tile = (img: HTMLImageElement | null, t: Json, cx: number, top: number, w: number, angle: number) => {
    const h = w * 1.5;
    ctx.save();
    ctx.translate(cx, top + h / 2);
    ctx.rotate((angle * Math.PI) / 180);
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 50;
    ctx.shadowOffsetY = 28;
    roundRect(ctx, -w / 2, -h / 2, w, h, 22);
    ctx.fillStyle = '#2a1840';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.clip();
    if (img) drawCover(ctx, img, -w / 2, -h / 2, w, h);
    else {
      const g = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
      g.addColorStop(0, '#7c5cff');
      g.addColorStop(1, '#ff5a36');
      ctx.fillStyle = g;
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.fillStyle = '#fff';
      ctx.font = f(800, 40);
      ctx.fillText(fit(ctx, nameOf(t), w - 48), -w / 2 + 24, h / 2 - 32);
    }
    ctx.restore();
  };
  if (picks[1]) tile(imgs[1], picks[1], W / 2 - 250, 470, 330, -9);
  if (picks[2]) tile(imgs[2], picks[2], W / 2 + 250, 470, 330, 9);
  if (picks[0]) tile(imgs[0], picks[0], W / 2, 400, 420, 0);

  const [value, label] = heroTime(r);
  ctx.fillStyle = '#fff';
  ctx.font = f(800, 220);
  spacing(-10);
  ctx.fillText(fit(ctx, value, inner), X - 8, 1235);
  spacing(0);
  ctx.font = f(700, 48);
  ctx.fillStyle = '#ffb199';
  ctx.fillText(fit(ctx, label, inner), X, 1303);
  const counts = countsLine(r);
  if (counts) {
    ctx.font = f(600, 40);
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.fillText(fit(ctx, counts, inner), X, 1365);
  }

  const p = personaText(r.persona);
  ctx.font = f(800, 54);
  const pw = Math.min(inner, ctx.measureText(p.name).width + 190);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  roundRect(ctx, X, 1412, pw, 120, 60);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = f(400, 64);
  ctx.fillText(p.emoji, X + 36, 1495);
  ctx.font = f(800, 54);
  ctx.fillText(fit(ctx, p.name, pw - 170), X + 134, 1490);

  const col = (inner - 40) / 2;
  const pick = (title: string, t: Json, x: number) => {
    if (!t) return;
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.font = f(800, 28);
    spacing(4);
    ctx.fillText(fit(ctx, title.toUpperCase(), col), x, 1612);
    spacing(0);
    ctx.fillStyle = '#fff';
    ctx.font = f(800, 46);
    wrap2(ctx, nameOf(t), col).forEach((line, i) => ctx.fillText(line, x, 1672 + i * 52));
  };
  const picksRow = [[pickLabels(r)[0], r.topMovies[0]], [pickLabels(r)[1], r.topSeries[0]]].filter(([, t]) => t);
  picksRow.forEach(([title, t], i) => pick(title, t, X + i * (col + 40)));

  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.font = f(700, 34);
  spacing(2);
  ctx.fillText('laststream.app', X, H - 84);
  spacing(0);
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('blob'))), 'image/png'));
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rad: number) {
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}
