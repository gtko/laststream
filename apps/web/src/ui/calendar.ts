/* Calendrier des suivis (#/calendar) et rangée d'accueil « Cette semaine dans tes suivis ». */
import { canonical } from './seasons';
import { soonItemHTML } from './soon';
import { postLt, tmdb } from '../data/lt';
import { getRegion } from '../data/prefs';
import { episodeLabel, groupByDate, mergeEpisodes, movieReleases, type CalEvent } from '../data/calendar';
import type { Canon } from '../data/series';
import { userStore, type FollowEntry } from '../data/userStore';
import { followedAirings, loadGuide } from '../data/showsApi';
import { hhmm, localDate } from '../data/shows';
import { listOf, register } from './catalog.js';
import { addDays, countdown, fmtShort, todayStr } from './dates';
import { row, section } from './fragments.js';
import { state } from './state.js';
import { observeTiles, tileCard } from './tiles.js';
import { t as tr } from '../i18n';

const cache = new Map<string, Promise<CalEvent[]>>();

type Follow = Pick<FollowEntry, 'type' | 'id' | 'title' | 'poster'>;

function itemOf(type: string, id: number, name: string, poster: string | null | undefined, backdrop: string | null | undefined) {
  const raw: Record<string, unknown> = { id, poster_path: poster || '', backdrop_path: backdrop || '' };
  raw[type === 'tv' ? 'name' : 'title'] = name;
  return register(listOf({ results: [raw] }, type)[0]);
}

async function canonEvents(f: Follow, from: string, to: string, canon: Canon): Promise<CalEvent[]> {
  const d = await tmdb('tv/' + f.id);
  const it = itemOf('tv', f.id, d.name || f.title, d.poster_path || f.poster, d.backdrop_path);
  return canon.seasons.filter((s) => s.number > 0).flatMap((s) => s.episodes)
    .filter((e) => e.airDate && e.airDate >= from && e.airDate <= to)
    .map((e) => ({ date: e.airDate, kind: 'episode' as const, key: it.key, title: it.name, poster: d.poster_path || f.poster, label: episodeLabel(e.season, e.episode), season: e.season, episode: e.episode, epTitle: e.name, backdrop: d.backdrop_path }));
}

type TmdbSeason = { season_number: number; air_date?: string };

async function seriesEvents(f: Follow, from: string, to: string): Promise<CalEvent[]> {
  const canon = await canonical(f.id);
  if (canon) return canonEvents(f, from, to, canon);
  const d = await tmdb('tv/' + f.id);
  const seasons: TmdbSeason[] = (d.seasons || []).filter((s: TmdbSeason) => s.season_number > 0).sort((a: TmdbSeason, b: TmdbSeason) => a.season_number - b.season_number);
  // Saisons qui peuvent diffuser dans la période : débutées avant sa fin, et suivies d'une saison qui commence après son début.
  const wanted = seasons.filter((s, i) => {
    const start = s.air_date || '9999';
    const nx = seasons[i + 1];
    const nextStart = nx && nx.air_date;
    return start <= to && (!nextStart || nextStart >= from);
  }).slice(-3);
  const it = itemOf('tv', f.id, d.name || f.title, d.poster_path || f.poster, d.backdrop_path);
  const out: CalEvent[] = [];
  const nextEp = d.next_episode_to_air;
  if (nextEp && nextEp.air_date >= from && nextEp.air_date <= to) {
    out.push({ date: nextEp.air_date, kind: 'episode', key: it.key, title: it.name, poster: d.poster_path || f.poster, label: episodeLabel(nextEp.season_number, nextEp.episode_number), season: nextEp.season_number, episode: nextEp.episode_number, epTitle: nextEp.name, backdrop: d.backdrop_path });
  }
  const res = await Promise.allSettled(wanted.map((s) => tmdb('tv/' + f.id + '/season/' + s.season_number)));
  res.forEach((r, i) => {
    if (r.status !== 'fulfilled') return;
    const sn = (wanted[i] as TmdbSeason).season_number;
    (r.value.episodes || []).forEach((e: { air_date?: string; episode_number: number; name?: string }) => {
      if (!e.air_date || e.air_date < from || e.air_date > to) return;
      if (out.some((x) => x.date === e.air_date && x.label === episodeLabel(sn, e.episode_number))) return;
      out.push({ date: e.air_date, kind: 'episode', key: it.key, title: it.name, poster: d.poster_path || f.poster, label: episodeLabel(sn, e.episode_number), season: sn, episode: e.episode_number, epTitle: e.name, backdrop: d.backdrop_path });
    });
  });
  return out;
}

async function movieEvents(f: Follow, from: string, to: string): Promise<CalEvent[]> {
  const d = await tmdb('movie/' + f.id, { append_to_response: 'release_dates' });
  const it = itemOf('movie', f.id, d.title || f.title, d.poster_path || f.poster, d.backdrop_path);
  return movieReleases(d.release_dates && d.release_dates.results, getRegion().code, d.release_date)
    .filter((r) => r.date >= from && r.date <= to)
    .map((r) => ({ date: r.date, kind: 'movie' as const, key: it.key, title: it.name, poster: d.poster_path || f.poster, label: r.label }));
}

type Credit = { id: number; media_type?: string; release_date?: string; first_air_date?: string; poster_path?: string; backdrop_path?: string; title?: string; name?: string };

async function personEvents(f: Follow, from: string, to: string): Promise<CalEvent[]> {
  const j = await tmdb('person/' + f.id + '/combined_credits');
  const seen = new Set<string>();
  const out: CalEvent[] = [];
  (j.cast || []).concat(j.crew || []).forEach((c: Credit) => {
    const date = String(c.release_date || c.first_air_date || '').slice(0, 10);
    if ((c.media_type !== 'movie' && c.media_type !== 'tv') || !c.poster_path || date < from || date > to) return;
    const k = c.media_type + ':' + c.id;
    if (seen.has(k)) return;
    seen.add(k);
    const it = itemOf(c.media_type, c.id, (c.title || c.name) as string, c.poster_path, c.backdrop_path);
    out.push({ date, kind: 'person', key: it.key, title: it.name, poster: c.poster_path, label: tr('Avec {title}', { title: f.title }) });
  });
  return out;
}

/** Diffusions TV (guide) des émissions et séries suivies, dans la période ; une seule requête de guide, mise en cache. */
async function airingEvents(follows: Follow[], from: string, to: string): Promise<CalEvent[]> {
  if (!follows.some((f) => f.type === 'tv')) return [];
  const guide = await loadGuide();
  return followedAirings(follows, guide, localDate, hhmm, Math.floor(Date.now() / 1000)).filter((e) => e.date >= from && e.date <= to);
}

/** Suivis sans doublon : un titre suivi deux fois n'est chargé qu'une fois. */
const uniqueFollows = (follows: Follow[]): Follow[] => [...new Map(follows.map((f) => [f.type + ':' + f.id, f])).values()];

/** Nombre maximal de suivis chargés en même temps (sans cela, N suivis lancent N chaînes de requêtes en parallèle). */
export const CAL_CONCURRENCY = 3;

/** Comme `Promise.allSettled(items.map(fn))`, mais au plus `n` appels en vol à la fois. */
export async function settleLimited<T, R>(items: readonly T[], n: number, fn: (item: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      try {
        out[i] = { status: 'fulfilled', value: await fn(items[i] as T) };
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
export async function fetchCalendarBatch(follows: readonly { type: string; id: number }[], from: string, to: string): Promise<CalEvent[] | null> {
  if (batchMissing || !follows.length) return null;
  try {
    const res = await postLt('calendar/batch', { from, to, follows: follows.map((f) => ({ type: f.type, id: f.id })) });
    if (res && Array.isArray(res.events)) return res.events;
    batchMissing = true;
  } catch (err) {
    // Route absente (404, 405, 501) : inutile de la redemander pendant la session. Autre erreur : repli pour cette fois.
    if ([404, 405, 501].includes((err as { status?: number } | null)?.status as number)) batchMissing = true;
  }
  return null;
}

/** Événements des suivis : une route groupée si lastAddon la fournit, sinon une requête par suivi, au plus CAL_CONCURRENCY à la fois. */
async function loadFollowEvents(follows: Follow[], from: string, to: string): Promise<CalEvent[]> {
  const unique = uniqueFollows(follows);
  const batch = await fetchCalendarBatch(unique, from, to);
  if (batch) return mergeEpisodes(batch);
  const rs = await settleLimited(unique, CAL_CONCURRENCY, (f) => (f.type === 'tv' ? seriesEvents(f, from, to) : f.type === 'movie' ? movieEvents(f, from, to) : personEvents(f, from, to)));
  return mergeEpisodes(rs.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])));
}

/** Événements des suivis dans une période ; une requête par suivi (ou une seule route groupée), mise en cache. */
export async function loadEvents(from: string | undefined, to: string | undefined): Promise<CalEvent[]> {
  const follows = userStore.getFollows();
  const sig = follows.map((f) => f.type + f.id).sort().join(',');
  const ck = from + '|' + to + '|' + sig;
  if (!cache.has(ck)) {
    const [a, b] = [from as string, to as string];
    const p = loadFollowEvents(follows, a, b)
      .then(async (evs) => evs.concat(await airingEvents(follows, a, b).catch(() => [])));
    p.catch(() => cache.delete(ck));
    cache.set(ck, p);
  }
  return cache.get(ck) as Promise<CalEvent[]>;
}

// ---------- Rangée d'accueil ----------
export async function renderFollowRow() {
  const slot = document.getElementById('follow-slot');
  if (!slot || !userStore.getFollows().length) return;
  const today = todayStr();
  const events = (await loadEvents(addDays(today, -1), addDays(today, 7))).filter((e) => e.kind !== 'person' || e.date >= today);
  const fresh = document.getElementById('follow-slot');
  if (!fresh || !events.length) return;
  const sorted = [...groupByDate(events).values()].flat();
  const seen = new Set<string>();
  const items = sorted.filter((e) => !seen.has(e.key) && seen.add(e.key)).slice(0, 20).map((e) => {
    const it = state.byKey.get(e.key);
    // Tout épisode (à venir ou déjà sorti) a la même carte : pastille de date, badge, affiche au même emplacement.
    if (e.kind === 'episode' && e.season) return soonOf(e);
    return it ? tileCard(it, { variant: 'land', alwaysMeta: true, sub: e.label + ' · ' + (e.date < today ? 'sorti' : countdown(e.date) || fmtShort(e.date)) }) : '';
  }).filter(Boolean);
  if (!items.length) return;
  fresh.innerHTML = section('suivis', tr('Cette semaine dans tes suivis'), items, () => row(items.join(''))).replace('</h2>', ' <a class="row-link" href="#/calendar" data-calnav>' + tr('Calendrier') + '</a></h2>'); // eslint-disable-line laststream/no-html-sink -- gabarit interne, textes échappés par esc()
  observeTiles(fresh);
}

/** Carte d'épisode de la rangée d'accueil. */
const soonOf = (e: CalEvent) => soonItemHTML({ airDate: e.date, season: e.season as number, episode: e.episode as number, epTitle: e.epTitle, backdrop: e.backdrop, poster: e.poster, name: e.title }, e.key);
