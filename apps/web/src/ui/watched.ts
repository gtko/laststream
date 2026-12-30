import { runOnce, TOGGLE_COOLDOWN_MS } from './busy';
import { seasonEpisodes } from './seasons';
import { newEpisodeCount } from '../data/episodes';
import { refreshRatingUI, showRatePrompt } from './rate';
import { refreshNewBadges } from './tiles';
import { userStore } from '../data/userStore';
import { notifyHomeChange, setSeriesCompleted } from '../data/homeFilters';
import { markNext, updatePlayLabel } from './fiche';
import { detailEl, toast } from './dom';
import { ICON } from './icons';
import { progressResume } from './resume';
import { state } from './state';
import { refreshFicheEnds } from './ficheEnds';
import { t as tr } from '../i18n';
import type { WatchedRef } from '../data/userStore';

export interface SeriesModel { key: string; id: string | number; seasons?: Array<{ season_number: number; episode_count?: number }> }
const root = detailEl as HTMLElement;
const data = (el: Element) => (el as HTMLElement).dataset;

const today = () => new Date().toISOString().slice(0, 10);
const isAired = (e: { air_date?: string | null }) => !e.air_date || e.air_date <= today();

export function seasonAired() {
  const s = state.seasonEps;
  return s ? s.eps.filter(isAired).map((e) => ({ season: s.n, episode: e.episode_number })) : [];
}

function leaveWatchLater(key: string) {
  if (!userStore.inLater(key)) return;
  void import('../data/watchLater').then((m) => m.leaveIfWatched(key)).then((out) => { if (out) toast(tr('Vu : retiré de « À regarder plus tard »')); }, () => {});
}

const allWatched = (key: string, refs: WatchedRef[]) => refs.length > 0 && refs.every((r) => userStore.isWatched(key, r.season, r.episode));

export async function mark(key: string, refs: WatchedRef[] | null, watched: boolean) {
  const pending = userStore.setWatched(key, refs, watched);
  refreshWatchedUI();
  const ok = await pending;
  if (!ok) {
    refreshWatchedUI();
    toast(tr('Enregistrement impossible : modification annulée'));
  } else if (!watched && key.startsWith('tv:')) {
    setSeriesCompleted(key, false);
  } else if (watched && key.startsWith('movie:')) {
    showRatePrompt(key);
  }
  if (ok && watched) leaveWatchLater(key);
  return ok;
}

export function refreshWatchedUI() {
  refreshFicheEnds();
  const m = state.model;
  if (m && m.type === 'tv') {
    root.querySelectorAll<HTMLElement>('.ep[data-ep]').forEach((li) => {
      const [s, e] = (li.dataset.ep as string).split(':').map(Number) as [number, number];
      const on = userStore.isWatched(m.key, s, e);
      li.classList.toggle('is-seen', on);
      const bar = li.querySelector<HTMLElement>('.ep-bar > span');
      const rs = on ? null : progressResume(userStore.getProgress(m.key, s, e));
      if (bar) bar.style.width = on ? '100%' : (rs ? Math.round(rs.ratio * 100) : 0) + '%';
      const b = li.querySelector('.ep-seen');
      if (b) {
        b.setAttribute('aria-pressed', String(on));
        b.setAttribute('aria-label', (on ? tr('Marquer comme non vu : É') : tr('Marquer comme vu : É')) + e);
      }
    });
    const sb = root.querySelector<HTMLButtonElement>('[data-season-watch]');
    if (sb) {
      const refs = seasonAired();
      const all = allWatched(m.key, refs);
      const long = all ? tr('Marquer la saison comme non vue') : tr('Marquer la saison comme vue');
      const l = sb.querySelector('.sw-l');
      const sh = sb.querySelector('.sw-s');
      if (l) l.textContent = long; else sb.textContent = long;
      if (sh) sh.textContent = all ? tr('Saison non vue') : tr('Saison vue');
      sb.dataset.state = all ? 'on' : 'off';
      sb.disabled = !refs.length;
    }
    updatePlayLabel(m);
    markNext(m);
    const nc = root.querySelector<HTMLElement>('#f-newcount');
    if (nc) {
      const n = newEpisodeCount(m.seasons || [], m.lastAired, userStore.watchedEpisodes(m.key).map((x) => ({ season: x.season, episode: x.episode })));
      nc.hidden = !n;
      nc.textContent = n === 1 ? tr('1 nouvel épisode') : tr('{n} nouveaux épisodes', { n });
    }
  }
  refreshRatingUI();
  refreshNewBadges();
  notifyHomeChange();
  document.querySelectorAll('[data-tile^="movie:"]').forEach((el) => {
    const on = userStore.isWatched(data(el).tile as string);
    const media = el.querySelector('.card-media');
    if (!media) return;
    const badge = media.querySelector('.t-watched');
    if (on && !badge) media.insertAdjacentHTML('beforeend', '<span class="t-watched" aria-hidden="true" title="' + tr('Vu') + '">' + ICON.check + '</span>'); // eslint-disable-line laststream/no-html-sink
    else if (!on && badge) badge.remove();
  });
}

async function seriesAired(m: SeriesModel) {
  const seasons = (m.seasons || []).filter((s) => s.season_number > 0);
  const lists = await Promise.all(seasons.map((s) => seasonEpisodes(m.id, s.season_number).catch(() => null)));
  const out: WatchedRef[] = [];
  lists.forEach((d, i) => {
    if (d && d.episodes) d.episodes.filter(isAired).forEach((e) => out.push({ season: seasons[i]!.season_number, episode: e.episode_number }));
  });
  return out;
}

function untilHere(m: SeriesModel, s: number, e: number) {
  const out: WatchedRef[] = [];
  (m.seasons || []).filter((x) => x.season_number > 0 && x.season_number < s).forEach((x) => {
    for (let k = 1; k <= (x.episode_count || 0); k++) out.push({ season: x.season_number, episode: k });
  });
  for (let k = 1; k <= e; k++) out.push({ season: s, episode: k });
  return out;
}

function closeMenu() {
  root.querySelectorAll<HTMLElement>('.f-eps-head .ep-menu').forEach((x) => { x.hidden = true; });
  root.querySelectorAll('[data-eps-menu]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
}

const once = <T>(key: string, el: Element, fn: () => Promise<T>) => runOnce(key, fn, { el, cooldown: TOGGLE_COOLDOWN_MS });

export const seasonLockKey = (key: string, season: unknown) => 'season:' + key + ':' + season;

document.addEventListener('click', async (e) => {
  const t = e.target instanceof Element ? e.target : null;
  if (!t) return;
  const m = state.model;
  const menuBtn = t.closest('[data-eps-menu]');
  if (menuBtn) {
    e.preventDefault();
    const menu = (menuBtn.parentElement as HTMLElement).querySelector('.ep-menu') as HTMLElement;
    const open = menu.hidden;
    closeMenu();
    menu.hidden = !open;
    menuBtn.setAttribute('aria-expanded', String(open));
    if (open) { const first = menu.querySelector('button'); if (first) first.focus(); }
    return;
  }
  if (!t.closest('.f-eps-head .ep-menu')) closeMenu();
  if (!m) return;
  const seasonBtn = t.closest('[data-season-watch]');
  if (seasonBtn) {
    e.preventDefault();
    await once(seasonLockKey(m.key, state.seasonEps && state.seasonEps.n), seasonBtn, () => {
      const refs = seasonAired();
      return mark(m.key, refs, !allWatched(m.key, refs));
    });
    return;
  }
  const series = t.closest('[data-series-watch]');
  if (series) {
    e.preventDefault();
    closeMenu();
    await once('series:' + m.key + ':' + data(series).seriesWatch, series, async () => {
      toast(tr('Marquage de la série…'));
      const refs = await seriesAired(m);
      if (state.model !== m) return;
      await mark(m.key, refs, data(series).seriesWatch === '1');
    });
    return;
  }
  const upto = t.closest('[data-upto]');
  if (upto) {
    e.preventDefault();
    const [s, ep] = (data(upto).upto as string).split(':').map(Number) as [number, number];
    await once('upto:' + m.key + ':' + s + ':' + ep, upto, async () => {
      await mark(m.key, untilHere(m, s, ep), true);
      toast(tr('Marqué comme vu jusqu’à É') + ep);
    });
    return;
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && root.querySelector('.f-eps-head .ep-menu:not([hidden])')) { e.stopPropagation(); closeMenu(); }
}, true);

export async function markSeries(m: SeriesModel, watched: boolean) {
  const refs = await seriesAired(m);
  if (!refs.length) throw new Error(tr('aucun épisode diffusé connu pour cette série'));
  const ok = await mark(m.key, refs, watched);
  if (ok && watched) setSeriesCompleted(m.key, true);
  return ok;
}

export function toggleEpisode(btn: Element) {
  const m = state.model;
  if (!m) return Promise.resolve(false);
  const [s, e] = (data(btn).seen as string).slice(m.key.length + 1).split(':').map(Number) as [number, number];
  return mark(m.key, [{ season: s, episode: e }], !userStore.isWatched(m.key, s, e));
}
