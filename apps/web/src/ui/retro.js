/* Rétrospective de l'année (#/retro[/année], LAST-1691) : écrans animés plein écran façon « stories », puis une page de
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
import { IMG } from './constants.js';
import { detailEl, toast } from './dom.js';
import { teardownFiche } from './fiche.js';
import { topBar } from './fragments.js';
import { state } from './state.js';
import { esc } from './util.js';
import { t as tr, intlLocale } from '../i18n';

const MONTHS = [tr('janvier'), tr('février'), tr('mars'), tr('avril'), tr('mai'), tr('juin'), tr('juillet'), tr('août'), tr('septembre'), tr('octobre'), tr('novembre'), tr('décembre')];
const MONTH_LETTER = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
/** Durée d'un écran avant le suivant (ms). */
const SLIDE_MS = 7000;

const storage = () => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};
const int = (n) => Math.round(n).toLocaleString(intlLocale());
const hours = (minutes) => Math.round(minutes / 60);
const fmtDayLabel = (day) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long' });
};
const fmtHM = (minutes) => {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h ? (m ? tr('{h} h {m}', { h, m: String(m).padStart(2, '0') }) : tr('{h} h', { h })) : tr('{m} min', { m });
};
const nameOf = (t) => t.name || tr('Titre sans fiche');
const poster = (path, cls = 'retro-poster') => (path ? '<img class="' + cls + '" src="' + esc(IMG('w342', path)) + '" alt="" loading="eager" decoding="async">' : '<span class="' + cls + ' is-blank" aria-hidden="true"></span>');
const reduceMotion = () => {
  try {
    return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  } catch {
    return false;
  }
};

let runId = 0;
/** Résultat affiché (page et écrans) : l'image à partager en est tirée. */
let current = null;
/** Écrans ouverts : { el, index, timer, ... } ; null s'ils sont fermés. */
let stories = null;

/** Ouvre la rétrospective de `year` (par défaut celle de la saison : voir retroYearFor) pour le profil actif. */
export function showRetro(year) {
  if (isKidProfile()) return undefined;
  teardownFiche();
  closeStories();
  state.kind = 'retro';
  const y = Number(year) || retroYearFor(Date.now());
  document.title = tr('Rétrospective {year} · Laststream', { year: y });
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes dynamiques (noms, genres, profil) échappés par esc
  detailEl.innerHTML = topBar(false) +
    '<article class="svc-page retro-page" aria-labelledby="retro-title">' +
    '<header class="retro-head"><p class="svc-eyebrow">' + tr('Rétrospective') + '</p>' +
    '<h1 class="retro-title" id="retro-title" tabindex="-1">' + tr('Ton année {year}', { year: y }) + '</h1></header>' +
    '<div class="retro-body" id="retro-body" aria-live="polite"><p class="row-msg">' + tr('On rembobine ton année…') + '</p></div></article>';
  detailEl.querySelector('#retro-title')?.focus({ preventScroll: true });
  return load(y);
}

/** Démontage (navigation ailleurs) : écrans fermés, calcul en cours abandonné. */
export function teardownRetro() {
  runId++;
  closeStories();
}

async function load(year) {
  const mine = ++runId;
  const profile = userStore.currentProfile();
  let items;
  try {
    items = (await getYearPlays(profile.id, year)).items;
  } catch {
    if (mine === runId) paintError();
    return;
  }
  if (mine !== runId) return;
  const plays = playsOfYear(items, year);
  const metas = await loadMetas(plays);
  if (mine !== runId || state.kind !== 'retro') return;
  current = computeRetro({ plays, metas, year });
  current.who = profile.name || '';
  paintPage(current);
  if (!current.empty) openStories(current);
}

/** Fiches TMDB des titres les plus regardés : cache des statistiques (avec affiche), sinon TMDB, 8 appels à la fois. */
async function loadMetas(plays) {
  const cache = readMetaCache(storage());
  const now = Date.now();
  const metas = new Map();
  const missing = [];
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

function paintError() {
  const body = detailEl.querySelector('#retro-body');
  if (!body) return;
  body.innerHTML = '<div class="retro-empty"><p class="retro-empty-t">' + tr('Rétrospective indisponible pour l’instant') + '</p>' +
    '<p>' + tr('L’historique du compte n’a pas pu être lu. Vérifie la connexion, puis réessaie.') + '</p>' +
    '<button type="button" class="btn btn-primary" data-retro-retry>' + tr('Réessayer') + '</button></div>';
  body.querySelector('[data-retro-retry]')?.addEventListener('click', () => { void showRetro(current?.year); });
}

// ---------- Page de synthèse ----------

function paintPage(r) {
  const body = detailEl.querySelector('#retro-body');
  if (!body) return;
  if (r.empty) {
    // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes dynamiques (noms, genres, profil) échappés par esc
    body.innerHTML = '<div class="retro-empty"><p class="retro-empty-t">' + tr('Rien à rembobiner pour {year}', { year: r.year }) + '</p>' +
      '<p>' + tr('La rétrospective compte les films et les épisodes lus dans Laststream cette année. Les titres seulement marqués « vu » n’y figurent pas.') + '</p>' +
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

function footText(r) {
  const parts = [tr('Calcul sur les films et les épisodes lus dans Laststream en {year}, à l’heure de cet appareil. Les titres marqués « vu » à la main n’y figurent pas.', { year: r.year })];
  if (r.totals.estimatedShare >= 0.05) parts.push(tr('Une partie des durées est estimée.'));
  parts.push(tr('L’image partagée ne montre ni ton nom, ni tes dates, ni tes horaires.'));
  return parts.join(' ');
}

/** Carte récapitulative (page et dernier écran) : mêmes informations que l'image partagée. */
function summaryCard(r) {
  const p = personaText(r.persona);
  const list = (items) => items.slice(0, 3).map((t, i) => '<li><span class="rs-rank">' + (i + 1) + '</span><span class="rs-name">' + esc(nameOf(t)) + '</span></li>').join('');
  return '<section class="retro-card" aria-label="' + esc(tr('Résumé de ton année {year}', { year: r.year })) + '">' +
    '<p class="rc-brand">Laststream · ' + r.year + '</p>' +
    '<p class="rc-persona"><span class="rc-emoji" aria-hidden="true">' + p.emoji + '</span>' + esc(p.name) + '</p>' +
    '<div class="rc-nums">' +
    '<div><strong>' + int(hours(r.totals.minutes)) + '</strong><span>' + tr('heures') + '</span></div>' +
    '<div><strong>' + int(r.totals.movies) + '</strong><span>' + (r.totals.movies === 1 ? tr('film') : tr('films')) + '</span></div>' +
    '<div><strong>' + int(r.totals.episodes) + '</strong><span>' + (r.totals.episodes === 1 ? tr('épisode') : tr('épisodes')) + '</span></div>' +
    '</div>' +
    '<div class="rc-lists">' +
    (r.topMovies.length ? '<div><h3>' + tr('Films') + '</h3><ol>' + list(r.topMovies) + '</ol></div>' : '') +
    (r.topSeries.length ? '<div><h3>' + tr('Séries') + '</h3><ol>' + list(r.topSeries) + '</ol></div>' : '') +
    '</div>' +
    (r.genres[0] ? '<p class="rc-genre">' + tr('Genre de l’année : <strong>{genre}</strong>', { genre: esc(r.genres[0].name) }) + '</p>' : '') +
    '</section>';
}

// ---------- Écrans animés ----------

/** Écrans de la rétrospective, dans l'ordre ; ceux sans données sont omis. */
function buildSlides(r) {
  const slides = [];
  const add = (theme, html) => slides.push({ theme, html });
  const t = r.totals;
  const who = r.who ? esc(r.who) + ', ' : '';

  add('intro', '<p class="rs-eyebrow">Laststream</p>' +
    '<h2 class="rs-year" aria-label="' + r.year + '">' + String(r.year).split('').map((c, i) => '<span style="--i:' + i + '">' + c + '</span>').join('') + '</h2>' +
    '<p class="rs-lead">' + tr('{who}on rembobine ton année ?', { who }) + '</p>');

  const days = t.minutes / 1440;
  add('time', '<p class="rs-kicker">' + tr('Cette année, tu as regardé') + '</p>' +
    '<p class="rs-huge"><span data-count="' + hours(t.minutes) + '">0</span><small>' + tr('heures') + '</small></p>' +
    (days >= 1 ? '<p class="rs-lead">' + tr('soit {days} jours entiers devant l’écran', { days: int(Math.floor(days)) }) + '</p>' : '') +
    '<ul class="rs-chips">' +
    (t.movies ? '<li>' + tr('{n} films', { n: int(t.movies) }) + '</li>' : '') +
    (t.episodes ? '<li>' + tr('{n} épisodes', { n: int(t.episodes) }) + '</li>' : '') +
    '<li>' + tr('{n} jours de séances', { n: int(t.days) }) + '</li></ul>');

  const bm = bestMonth(r);
  if (bm >= 0) {
    const max = Math.max(...r.months);
    add('months', '<p class="rs-kicker">' + tr('Ton mois le plus intense') + '</p>' +
      '<h2 class="rs-title">' + esc(MONTHS[bm]) + '</h2>' +
      '<p class="rs-lead">' + tr('{d} de films et de séries', { d: fmtHM(r.months[bm]) }) + '</p>' +
      '<div class="rs-months" role="img" aria-label="' + esc(tr('Heures regardées par mois')) + '">' +
      r.months.map((m, i) => '<span class="' + (i === bm ? 'is-best' : '') + '" style="--h:' + (max && m > 0 ? Math.max(0.03, m / max) : 0).toFixed(3) + ';--i:' + i + '"><i></i><b>' + MONTH_LETTER[i] + '</b></span>').join('') +
      '</div>');
  }

  if (r.genres.length) {
    add('genres', '<p class="rs-kicker">' + tr('Ton genre de l’année') + '</p>' +
      '<h2 class="rs-title">' + esc(r.genres[0].name) + '</h2>' +
      '<ol class="rs-bars">' + r.genres.map((g, i) => '<li style="--w:' + Math.max(0.04, g.share / r.genres[0].share).toFixed(3) + ';--i:' + i + '"><span>' + esc(g.name) + '</span><b>' + Math.round(g.share * 100) + ' %</b><i></i></li>').join('') + '</ol>');
  }

  if (r.topMovies.length) {
    const top = r.topMovies[0];
    add('movies', '<p class="rs-kicker">' + tr('Tes films de l’année') + '</p>' +
      '<div class="rs-hero">' + poster(top.poster, 'retro-poster is-big') + '<div><span class="rs-rank">1</span><h2 class="rs-name">' + esc(nameOf(top)) + '</h2>' +
      (top.year ? '<p class="rs-lead">' + top.year + '</p>' : '') + '</div></div>' +
      (r.topMovies.length > 1 ? '<ol class="rs-row" start="2">' + r.topMovies.slice(1).map((m, i) => '<li style="--i:' + i + '">' + poster(m.poster) + '<span>' + esc(nameOf(m)) + '</span></li>').join('') + '</ol>' : ''));
  }

  if (r.topSeries.length) {
    const top = r.topSeries[0];
    add('series', '<p class="rs-kicker">' + tr('Ta série de l’année') + '</p>' +
      '<div class="rs-hero">' + poster(top.poster, 'retro-poster is-big') + '<div><span class="rs-rank">1</span><h2 class="rs-name">' + esc(nameOf(top)) + '</h2>' +
      '<p class="rs-lead">' + (top.count ? tr('{n} épisodes · {d}', { n: int(top.count), d: fmtHM(top.minutes) }) : fmtHM(top.minutes)) + '</p></div></div>' +
      (r.topSeries.length > 1 ? '<ol class="rs-row" start="2">' + r.topSeries.slice(1).map((m, i) => '<li style="--i:' + i + '">' + poster(m.poster) + '<span>' + esc(nameOf(m)) + '</span></li>').join('') + '</ol>' : ''));
  }

  if (r.binge && r.binge.episodes >= 3) {
    add('binge', '<p class="rs-kicker">' + tr('Ta plus grosse session') + '</p>' +
      '<p class="rs-huge"><span data-count="' + r.binge.episodes + '">0</span><small>' + tr('épisodes') + '</small></p>' +
      '<p class="rs-lead">' + tr('de <strong>{name}</strong> en une seule journée, le {day}.', { name: esc(nameOf(r.binge)), day: esc(fmtDayLabel(r.binge.day)) }) + '</p>' +
      (r.binge.poster ? '<div class="rs-binge">' + Array.from({ length: Math.min(r.binge.episodes, 6) }, (_, i) => '<span style="--i:' + i + '">' + poster(r.binge.poster) + '</span>').join('') + '</div>' : ''));
  }

  if (r.people.length) {
    add('people', '<p class="rs-kicker">' + tr('Les visages de ton année') + '</p>' +
      '<ol class="rs-people">' + r.people.map((p, i) => '<li style="--i:' + i + '"><span class="rs-rank">' + (i + 1) + '</span><span class="rs-pname">' + esc(p.name) + '</span><span class="rs-pmeta">' + esc(fmtHM(p.minutes)) + '</span></li>').join('') + '</ol>');
  }

  const facts = [];
  if (r.recordDay) facts.push('<li style="--i:0"><span>' + tr('Ta soirée record') + '</span><strong>' + esc(fmtHM(r.recordDay.minutes)) + '</strong><em>' + esc(fmtDayLabel(r.recordDay.day)) + '</em></li>');
  if (r.lateNight) facts.push('<li style="--i:1"><span>' + tr('Ta séance la plus tardive') + '</span><strong>' + esc(clockLabel(r.lateNight.at)) + '</strong><em>' + esc(r.lateNight.name ?? '') + '</em></li>');
  const wd = bestWeekday(r);
  const dp = bestDaypart(r);
  if (wd >= 0 && dp >= 0) facts.push('<li style="--i:2"><span>' + tr('Ton créneau favori') + '</span><strong>' + esc(WEEKDAYS[wd]) + '</strong><em>' + esc(DAYPARTS[dp].toLowerCase()) + '</em></li>');
  if (facts.length) add('records', '<p class="rs-kicker">' + tr('Tes soirées records') + '</p><ul class="rs-facts">' + facts.join('') + '</ul>');

  const p = personaText(r.persona);
  add('persona', '<p class="rs-kicker">' + tr('Ton profil de l’année') + '</p>' +
    '<p class="rs-emoji" aria-hidden="true">' + p.emoji + '</p>' +
    '<h2 class="rs-title">' + esc(p.name) + '</h2>' +
    '<p class="rs-lead">' + esc(p.line) + '</p>');

  add('outro', summaryCard(r) +
    '<div class="rs-actions">' +
    '<button type="button" class="btn btn-primary" data-rs-share>' + tr('Partager l’image') + '</button>' +
    '<button type="button" class="btn btn-ghost" data-rs-close>' + tr('Terminer') + '</button></div>');
  return slides;
}

function openStories(r) {
  closeStories();
  const slides = buildSlides(r);
  const el = document.createElement('div');
  el.className = 'retro-stories';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', tr('Rétrospective {year}', { year: r.year }));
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
  el.querySelector('[data-rs-next]')?.focus({ preventScroll: true });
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
  const target = detailEl.querySelector('[data-retro-play]') || back;
  target?.focus?.({ preventScroll: true });
}

function go(i) {
  const s = stories;
  if (!s) return;
  if (i >= s.count) { closeStories(); return; }
  const index = Math.max(0, i);
  const slides = s.el.querySelectorAll('.rs-slide');
  const bars = s.el.querySelectorAll('.rs-progress > span');
  slides.forEach((node, k) => {
    node.classList.toggle('is-on', k === index);
    node.classList.toggle('is-past', k < index);
    node.setAttribute('aria-hidden', k === index ? 'false' : 'true');
    node.inert = k !== index;
  });
  bars.forEach((b, k) => {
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
  const bar = s.el.querySelectorAll('.rs-progress > span')[s.index];
  if (bar) { bar.classList.remove('is-on'); void bar.offsetWidth; bar.classList.add('is-on'); }
  s.timer = setTimeout(() => go(s.index + 1), s.remaining);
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
  s.timer = setTimeout(() => go(s.index + 1), s.remaining);
}

/** Compteurs animés (`data-count`) de l'écran affiché : de 0 à la valeur en ~1,2 s. */
function runCounters(slide) {
  if (!slide || !stories) return;
  cancelAnimationFrame(stories.raf);
  const nodes = [...slide.querySelectorAll('[data-count]')];
  if (!nodes.length) return;
  const targets = nodes.map((n) => Number(n.dataset.count) || 0);
  if (reduceMotion()) { nodes.forEach((n, k) => { n.textContent = int(targets[k]); }); return; }
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / 1200);
    const ease = 1 - Math.pow(1 - k, 3);
    nodes.forEach((n, j) => { n.textContent = int(targets[j] * ease); });
    if (k < 1 && stories) stories.raf = requestAnimationFrame(step);
  };
  stories.raf = requestAnimationFrame(step);
}

function onClick(e) {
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
function onHold(e) {
  if (!stories || (e.target instanceof Element && e.target.closest('button, a'))) return;
  clearTimeout(holdTimer);
  holdTimer = setTimeout(() => { if (stories) { stories.held = true; pause(); } }, 250);
}
function onRelease() {
  clearTimeout(holdTimer);
  if (stories?.held) resume();
}

function onKey(e) {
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

/**
 * Image 1080 × 1920 dessinée sur un canvas : année, heures, films, épisodes, trois films, trois séries, genre et profil
 * cinéphile. Aucun nom de profil, aucune date ni heure. Partage du système si possible, sinon téléchargement.
 */
async function shareImage(r) {
  let blob;
  try {
    blob = await drawShareImage(r);
  } catch {
    toast(tr('Impossible de préparer l’image.'));
    return;
  }
  const name = 'laststream-' + r.year + '.png';
  const file = typeof File === 'function' ? new File([blob], name, { type: 'image/png' }) : null;
  try {
    if (file && navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: tr('Mon année {year} sur Laststream', { year: r.year }) });
      return;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return;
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
function fit(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(s + '…').width > max) s = s.slice(0, -1);
  return s.trimEnd() + '…';
}

function drawShareImage(r) {
  const W = 1080;
  const H = 1920;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('canvas'));
  const font = getComputedStyle(document.documentElement).getPropertyValue('--ff-title').trim() || 'system-ui, sans-serif';
  const f = (weight, size) => weight + ' ' + size + 'px ' + font;

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#1b0b3a');
  bg.addColorStop(0.55, '#3a0f4f');
  bg.addColorStop(1, '#ff5a36');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = (x, y, rad, color) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  };
  glow(900, 260, 620, 'rgba(255,90,54,0.45)');
  glow(120, 1500, 700, 'rgba(124,92,255,0.45)');

  const X = 96;
  const inner = W - X * 2;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(255,255,255,0.78)';
  ctx.font = f(700, 40);
  ctx.fillText('Laststream', X, 150);
  ctx.fillStyle = '#fff';
  ctx.font = f(800, 230);
  ctx.fillText(String(r.year), X - 8, 370);
  ctx.font = f(600, 46);
  ctx.fillStyle = 'rgba(255,255,255,0.86)';
  ctx.fillText(fit(ctx, tr('Mon année en films et séries'), inner), X, 450);

  const p = personaText(r.persona);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  roundRect(ctx, X, 510, inner, 150, 36);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = f(400, 84);
  ctx.fillText(p.emoji, X + 34, 618);
  ctx.fillStyle = '#fff';
  ctx.font = f(800, 56);
  ctx.fillText(fit(ctx, p.name, inner - 190), X + 160, 604);

  const nums = [
    [int(hours(r.totals.minutes)), tr('heures')],
    [int(r.totals.movies), r.totals.movies === 1 ? tr('film') : tr('films')],
    [int(r.totals.episodes), r.totals.episodes === 1 ? tr('épisode') : tr('épisodes')],
  ];
  const colW = inner / 3;
  nums.forEach(([v, label], i) => {
    ctx.fillStyle = '#fff';
    ctx.font = f(800, 110);
    ctx.fillText(fit(ctx, v, colW - 16), X + i * colW, 840);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = f(600, 40);
    ctx.fillText(fit(ctx, label, colW - 16), X + i * colW, 900);
  });

  let y = 1010;
  const block = (title, items) => {
    if (!items.length) return;
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.font = f(800, 34);
    ctx.fillText(title.toUpperCase(), X, y);
    y += 22;
    items.slice(0, 3).forEach((t, i) => {
      y += 66;
      ctx.fillStyle = '#ffb199';
      ctx.font = f(800, 50);
      ctx.fillText(String(i + 1), X, y);
      ctx.fillStyle = '#fff';
      ctx.font = f(700, 50);
      ctx.fillText(fit(ctx, nameOf(t), inner - 70), X + 64, y);
    });
    y += 90;
  };
  block(tr('Mes films'), r.topMovies);
  block(tr('Mes séries'), r.topSeries);
  if (r.genres[0] && y < H - 220) {
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.font = f(800, 34);
    ctx.fillText(tr('Genre de l’année').toUpperCase(), X, y);
    ctx.fillStyle = '#fff';
    ctx.font = f(800, 64);
    ctx.fillText(fit(ctx, r.genres[0].name, inner), X, y + 78);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.font = f(700, 38);
  ctx.fillText('laststream.app', X, H - 96);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('blob'))), 'image/png'));
}

function roundRect(ctx, x, y, w, h, rad) {
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}
