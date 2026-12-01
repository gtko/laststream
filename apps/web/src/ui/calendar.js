/* Rangée d’accueil « Cette semaine dans tes suivis » et chargement des événements ; la page #/calendar est dans calendarPage.js. */
import { canonical } from './seasons.js';
import { soonItemHTML } from './soon.js';
import { postLt, tmdb } from '../data/lt';
import { getRegion } from '../data/prefs';
import { episodeLabel, groupByDate, mergeEpisodes, movieReleases } from '../data/calendar';
import { userStore } from '../data/userStore';
import { followedAirings, loadGuide } from '../data/showsApi';
import { hhmm, localDate } from '../data/shows';
import { listOf, register } from './catalog.js';
import { addDays, countdown, fmtShort, todayStr } from './dates.js';
import { row, section } from './fragments.js';
import { state } from './state.js';
import { observeTiles, tileCard } from './tiles.js';
import { t as tr } from '../i18n';

const cache = new Map();


function itemOf(type, id, name, poster, backdrop) {
  const raw = { id, poster_path: poster || '', backdrop_path: backdrop || '' };
  raw[type === 'tv' ? 'name' : 'title'] = name;
  return register(listOf({ results: [raw] }, type)[0]);
}

async function canonEvents(f, from, to, canon) {
  const d = await tmdb('tv/' + f.id);
  const it = itemOf('tv', f.id, d.name || f.title, d.poster_path || f.poster, d.backdrop_path);
  return canon.seasons.filter((s) => s.number > 0).flatMap((s) => s.episodes)
    .filter((e) => e.airDate && e.airDate >= from && e.airDate <= to)
    .map((e) => ({ date: e.airDate, kind: 'episode', key: it.key, title: it.name, poster: d.poster_path || f.poster, label: episodeLabel(e.season, e.episode), season: e.season, episode: e.episode, epTitle: e.name, backdrop: d.backdrop_path }));
}

async function seriesEvents(f, from, to) {
  const canon = await canonical(f.id);
  if (canon) return canonEvents(f, from, to, canon);
  const d = await tmdb('tv/' + f.id);
  const seasons = (d.seasons || []).filter((s) => s.season_number > 0).sort((a, b) => a.season_number - b.season_number);
  // Saisons qui peuvent diffuser dans la période : débutées avant sa fin, et suivies d'une saison qui commence après son début.
  const wanted = seasons.filter((s, i) => {
    const start = s.air_date || '9999';
    const nextStart = seasons[i + 1] && seasons[i + 1].air_date;
    return start <= to && (!nextStart || nextStart >= from);
  }).slice(-3);
  const it = itemOf('tv', f.id, d.name || f.title, d.poster_path || f.poster, d.backdrop_path);
  const out = [];
  const nextEp = d.next_episode_to_air;
  if (nextEp && nextEp.air_date >= from && nextEp.air_date <= to) {
    out.push({ date: nextEp.air_date, kind: 'episode', key: it.key, title: it.name, poster: d.poster_path || f.poster, label: episodeLabel(nextEp.season_number, nextEp.episode_number), season: nextEp.season_number, episode: nextEp.episode_number, epTitle: nextEp.name, backdrop: d.backdrop_path });
  }
  const res = await Promise.allSettled(wanted.map((s) => tmdb('tv/' + f.id + '/season/' + s.season_number)));
  res.forEach((r, i) => {
    if (r.status !== 'fulfilled') return;
    (r.value.episodes || []).forEach((e) => {
      if (!e.air_date || e.air_date < from || e.air_date > to) return;
      if (out.some((x) => x.date === e.air_date && x.label === episodeLabel(wanted[i].season_number, e.episode_number))) return;
      out.push({ date: e.air_date, kind: 'episode', key: it.key, title: it.name, poster: d.poster_path || f.poster, label: episodeLabel(wanted[i].season_number, e.episode_number), season: wanted[i].season_number, episode: e.episode_number, epTitle: e.name, backdrop: d.backdrop_path });
    });
  });
  return out;
}

async function movieEvents(f, from, to) {
  const d = await tmdb('movie/' + f.id, { append_to_response: 'release_dates' });
  const it = itemOf('movie', f.id, d.title || f.title, d.poster_path || f.poster, d.backdrop_path);
  return movieReleases(d.release_dates && d.release_dates.results, getRegion().code, d.release_date)
    .filter((r) => r.date >= from && r.date <= to)
    .map((r) => ({ date: r.date, kind: 'movie', key: it.key, title: it.name, poster: d.poster_path || f.poster, label: r.label }));
}

async function personEvents(f, from, to) {
  const j = await tmdb('person/' + f.id + '/combined_credits');
  const seen = new Set();
  const out = [];
  (j.cast || []).concat(j.crew || []).forEach((c) => {
    const date = String(c.release_date || c.first_air_date || '').slice(0, 10);
    if ((c.media_type !== 'movie' && c.media_type !== 'tv') || !c.poster_path || date < from || date > to) return;
    const k = c.media_type + ':' + c.id;
    if (seen.has(k)) return;
    seen.add(k);
    const it = itemOf(c.media_type, c.id, c.title || c.name, c.poster_path, c.backdrop_path);
    out.push({ date, kind: 'person', key: it.key, title: it.name, poster: c.poster_path, label: tr('Avec {title}', { title: f.title }) });
  });
  return out;
}

/** Diffusions TV (guide) des émissions et séries suivies, dans la période ; une seule requête de guide, mise en cache. */
async function airingEvents(follows, from, to) {
  if (!follows.some((f) => f.type === 'tv')) return [];
  const guide = await loadGuide();
  return followedAirings(follows, guide, localDate, hhmm, Math.floor(Date.now() / 1000)).filter((e) => e.date >= from && e.date <= to);
}

/** Suivis sans doublon : un titre suivi deux fois n'est chargé qu'une fois. */
const uniqueFollows = (follows) => [...new Map(follows.map((f) => [f.type + ':' + f.id, f])).values()];

/** Nombre maximal de suivis chargés en même temps (sans cela, N suivis lancent N chaînes de requêtes en parallèle). */
export const CAL_CONCURRENCY = 3;

/** Comme `Promise.allSettled(items.map(fn))`, mais au plus `n` appels en vol à la fois. */
export async function settleLimited(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      try {
        out[i] = { status: 'fulfilled', value: await fn(items[i]) };
      } catch (reason) {
        out[i] = { status: 'rejected', reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

/** Route serveur groupée (`POST lt/calendar/batch`, une seule requête pour tous les suivis) : sans elle, `null`. */
let batchMissing = false;
export async function fetchCalendarBatch(follows, from, to) {
  if (batchMissing || !follows.length) return null;
  try {
    const res = await postLt('calendar/batch', { from, to, follows: follows.map((f) => ({ type: f.type, id: f.id })) });
    if (res && Array.isArray(res.events)) return res.events;
    batchMissing = true;
  } catch (err) {
    // Route absente (404, 405, 501) : inutile de la redemander pendant la session. Autre erreur : repli pour cette fois.
    if ([404, 405, 501].includes(err && err.status)) batchMissing = true;
  }
  return null;
}

/** Événements des suivis : une route groupée si lastAddon la fournit, sinon une requête par suivi, au plus CAL_CONCURRENCY à la fois. */
async function loadFollowEvents(follows, from, to) {
  const unique = uniqueFollows(follows);
  const batch = await fetchCalendarBatch(unique, from, to);
  if (batch) return mergeEpisodes(batch);
  const rs = await settleLimited(unique, CAL_CONCURRENCY, (f) => (f.type === 'tv' ? seriesEvents(f, from, to) : f.type === 'movie' ? movieEvents(f, from, to) : personEvents(f, from, to)));
  return mergeEpisodes(rs.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])));
}

/** Événements des suivis dans une période ; une requête par suivi (ou une seule route groupée), mise en cache. */
export async function loadEvents(from, to) {
  const follows = userStore.getFollows();
  const sig = follows.map((f) => f.type + f.id).sort().join(',');
  const ck = from + '|' + to + '|' + sig;
  if (!cache.has(ck)) {
    const p = loadFollowEvents(follows, from, to)
      .then(async (evs) => evs.concat(await airingEvents(follows, from, to).catch(() => [])));
    p.catch(() => cache.delete(ck));
    cache.set(ck, p);
  }
  return cache.get(ck);
}

// ---------- Rangée d'accueil ----------
const soonOf = (e) => soonItemHTML({ airDate: e.date, season: e.season, episode: e.episode, epTitle: e.epTitle, backdrop: e.backdrop, poster: e.poster, name: e.title }, e.key);

export async function renderFollowRow() {
  const slot = document.getElementById('follow-slot');
  if (!slot || !userStore.getFollows().length) return;
  const today = todayStr();
  const events = (await loadEvents(addDays(today, -1), addDays(today, 7))).filter((e) => e.kind !== 'person' || e.date >= today);
  const fresh = document.getElementById('follow-slot');
  if (!fresh || !events.length) return;
  const sorted = [...groupByDate(events).values()].flat();
  const seen = new Set();
  const items = sorted.filter((e) => !seen.has(e.key) && seen.add(e.key)).slice(0, 20).map((e) => {
    const it = state.byKey.get(e.key);
    // Tout épisode (à venir ou déjà sorti) a la même carte : pastille de date, badge, affiche au même emplacement.
    if (e.kind === 'episode' && e.season) return soonOf(e);
    return it ? tileCard(it, { variant: 'land', alwaysMeta: true, sub: e.label + ' · ' + (e.date < today ? 'sorti' : countdown(e.date) || fmtShort(e.date)) }) : '';
  }).filter(Boolean);
  if (!items.length) return;
  fresh.innerHTML = section('suivis', tr('Cette semaine dans tes suivis'), items, () => row(items.join(''))).replace('</h2>', ' <a class="row-link" href="#/calendar" data-calnav>' + tr('Calendrier') + '</a></h2>');
  observeTiles(fresh);
}


// ---------- Page ----------
