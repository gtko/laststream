import '../styles/libraryPage.css';
import { infiniteList } from './infinite';
import { applyRestore } from './router';
import { paintTileRatings } from './rate';
import { isKidProfile } from '../data/auth';
import { userStore } from '../data/userStore';
import { onDataEvent } from '../data/events';
import { type Json, tmdb } from '../data/lt';
import { compareWatched, isWatchedComplete, type WatchedSort, type WatchedTitle, watchedProgressLabel } from '../data/watchedHistory';
import { animeKeys, effectiveWatchedAt } from '../data/migration/profileMarks';
import { autoRemoveOn, setAutoRemove } from '../data/watchLater';
import { applyOrder, getOrder, loadOrders, mergeVisible, type OrderedList, setOrder } from '../data/listOrder';
import { enableReorder } from './listReorder';
import { isTvDevice } from './device.js';
import { availOf, register, toItem } from './catalog';
import { detailEl, toast } from './dom';
import { teardownFiche } from './fiche';
import { libraryDownloadsCardHTML } from './downloadBtn';
import { socialAvailable } from './socialButton';
import { topBar } from './fragments';
import { laterItems, libItems, renderLater, renderLibrary } from './library';
import { state } from './state';
import { fillMissingPosters } from './posters';
import { observeTiles, posterCard } from './tiles';
import { loadVisibility, sharingAvailable, shareControlsHTML, visButtonHTML } from './libshare';
import { t as tr, intlLocale } from '../i18n';
import { channelsOn } from '../data/flags';

const MODES = ['later', 'library', 'watched'];
const root = detailEl as HTMLElement;
type ListItem = ReturnType<typeof laterItems>[number];
interface SeenView { t: WatchedTitle; it: Json; total: number }
type LibView = typeof state.libView;

export function setLibMode(mode: string) {
  state.libMode = MODES.includes(mode) ? mode : 'later';
  state.libView.sort = defaultSort(state.libMode);
  state.restoreY = null;
  showLibrary();
}

const listOf = (mode: string): OrderedList => (mode === 'library' ? 'library' : 'later');

export function defaultSort(mode: string) {
  if (mode === 'watched') return 'recent';
  return getOrder(listOf(mode)) ? 'manual' : 'date';
}

export function reorderHint() {
  if (isTvDevice()) return tr('Reste appuyé sur OK pour déplacer une affiche, puis flèches et OK pour la poser.');
  if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) return tr('Appui long sur une affiche, puis glisse-la à sa nouvelle place.');
  return tr('Glisse une affiche pour la déplacer.');
}

function syncPills() {
  root.querySelectorAll<HTMLElement>('[data-libm]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.libm === state.libMode)));
  root.querySelectorAll<HTMLElement>('[data-libf]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.libf === state.libView.type)));
  root.querySelectorAll<HTMLElement>('[data-libs]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.libs === state.libView.sort)));
  root.querySelectorAll('[data-libavail]').forEach((b) => b.setAttribute('aria-pressed', String(!!state.libView.avail)));
  root.querySelectorAll('[data-libhint]').forEach((p) => p.toggleAttribute('hidden', state.libView.sort !== 'manual'));
}

function byType(type: string, anime: Set<string>): (it: { key?: string; type: string; id: unknown }) => boolean {
  if (type === 'anime') return (it) => anime.has(it.key || it.type + ':' + it.id);
  return type === 'all' ? () => true : (it) => it.type === type;
}

const hasAnime = () => animeKeys().size > 0;

const pills = (label: string, html: string) => '<div class="pills" data-nav role="group" aria-label="' + label + '">' + html + '</div>';
const pill = (attr: string, value: string, text: string) => '<button type="button" class="pill" ' + attr + '="' + value + '">' + text + '</button>';

function controlsHTML() {
  const mode = state.libMode;
  const seen = mode === 'watched';
  if (state.libView.type === 'anime' && !hasAnime()) state.libView.type = 'all';
  const count = (n: number) => (n ? ' <span class="pill-n">' + n + '</span>' : '');
  const modes = pills(tr('Affichage'), pill('data-libm', 'later', tr('À regarder plus tard') + count(userStore.getLater().length)) +
    pill('data-libm', 'library', (isKidProfile() ? tr('Mes favoris') : tr('Ma bibliothèque')) + count(userStore.getLibrary().length)) + pill('data-libm', 'watched', tr('Vus')));
  const types = pills(tr('Filtrer'), pill('data-libf', 'all', tr('Tout')) + pill('data-libf', 'movie', tr('Films')) + pill('data-libf', 'tv', tr('Séries')) +
    (hasAnime() ? pill('data-libf', 'anime', tr('Anime')) : '') +
    (seen ? '' : '<button type="button" class="pill" data-libavail>' + tr('Disponibles maintenant') + '</button>'));
  const sorts = seen
    ? pills(tr('Trier'), pill('data-libs', 'recent', tr('Récemment vus')) + pill('data-libs', 'title', tr('Titre A→Z')) + pill('data-libs', 'year', tr('Année')))
    : pills(tr('Trier'), pill('data-libs', 'manual', tr('Mon ordre')) + pill('data-libs', 'date', tr('Derniers ajouts')) + pill('data-libs', 'old', tr('Plus anciens ajouts')) + pill('data-libs', 'title', tr('Titre A→Z')) + pill('data-libs', 'short', tr('Plus courts d’abord')));
  const auto = mode !== 'later' ? '' :
    '<label class="lib-auto"><input type="checkbox" data-libauto' + (autoRemoveOn() ? ' checked' : '') + '> ' + tr('Retirer un titre une fois vu') + '</label>';
  const hint = seen ? '' : '<p class="lib-hint" data-libhint hidden>' + reorderHint() + '</p>';
  return modes + types + sorts + auto + hint + (mode === 'library' ? shareControlsHTML() : '');
}

const detailCache = new Map<string, Promise<Json>>();

function detailOf(t: { key: string; type: string; id: unknown }): Promise<Json> {
  if (!detailCache.has(t.key)) {
    const p = t.type === 'movie' ? tmdb('movie/' + t.id, { append_to_response: 'release_dates,watch/providers' }) : tmdb('tv/' + t.id);
    detailCache.set(t.key, p.catch(() => { detailCache.delete(t.key); return null; }));
  }
  return detailCache.get(t.key) as Promise<Json>;
}

export function runtimeOf(raw: Json): number {
  if (!raw) return 0;
  if (raw.runtime) return Number(raw.runtime) || 0;
  const ep = Array.isArray(raw.episode_run_time) && raw.episode_run_time.find((m: number) => m > 0);
  return Number(ep || (raw.last_episode_to_air && raw.last_episode_to_air.runtime)) || 0;
}

export function availableNow(type: string, raw: Json, today: string): boolean {
  if (!raw) return true;
  if (type === 'movie') return availOf(raw).available !== false;
  const first = raw.first_air_date || (raw.last_episode_to_air && raw.last_episode_to_air.air_date);
  return !!first && first <= today;
}

const todayIso = () => new Date().toISOString().slice(0, 10);

async function arrange(items: ListItem[], v: LibView) {
  items = sortNow(items, v.sort);
  if (v.sort !== 'short' && !v.avail) return items;
  const details = await Promise.all(items.map(detailOf));
  const today = todayIso();
  let rows = items.map((it, i) => ({ it, raw: details[i], min: runtimeOf(details[i]) }));
  if (v.avail) rows = rows.filter((r) => availableNow(r.it.type, r.raw, today));
  if (v.sort === 'short') rows.sort((a, b) => (a.min || 1e9) - (b.min || 1e9));
  return rows.map((r) => r.it);
}

export function sortNow<T extends { key: string; added: number; name: string }>(items: T[], sort: string, mode: string = state.libMode): T[] {
  if (sort === 'title') return items.sort((a, b) => a.name.localeCompare(b.name, intlLocale()));
  if (sort === 'old') return items.sort((a, b) => a.added - b.added);
  items.sort((a, b) => b.added - a.added);
  return sort === 'manual' ? applyOrder(items, getOrder(listOf(mode)) || []) : items;
}

export function saveDrop(keys: string[], mode: string = state.libMode) {
  const all = mode === 'later' ? laterItems() : libItems();
  const base = sortNow(all, state.libView.sort === 'short' ? 'date' : state.libView.sort, mode).map((it) => it.key);
  const order = mergeVisible(base, keys);
  state.libView.sort = 'manual';
  syncPills();
  const saved = setOrder(listOf(mode), order);
  (mode === 'later' ? renderLater : renderLibrary)();
  return saved.catch(() => { toast(tr('Ordre gardé sur cet appareil : le compte n’a pas répondu.')); });
}

let stopReorder: (() => void) | null = null;

function armReorder(box: HTMLElement) {
  if (stopReorder) stopReorder();
  stopReorder = state.libMode === 'watched' ? null : enableReorder(box, (keys) => { void saveDrop(keys); });
}

const durLabel = (min: number) => (min >= 60 ? tr('{h} h {m}', { h: Math.floor(min / 60), m: String(min % 60).padStart(2, '0') }) : tr('{m} min', { m: min }));

function listCell(it: ListItem) {
  const opts = it.type === 'movie' && userStore.isWatched(it.key) ? { watched: true } : undefined;
  const card = posterCard(it, opts);
  return state.libMode === 'library' && sharingAvailable() ? '<div class="lib-cell">' + card + visButtonHTML(it.key) + '</div>' : card;
}

let listRun = 0;

export async function renderLibraryPage(restore?: boolean): Promise<void> {
  if (state.libMode === 'watched') return renderSeenPage(restore);
  const box = root.querySelector<HTMLElement>('#lib-grid');
  if (!box) return;
  const v = state.libView;
  syncPills();
  const later = state.libMode === 'later';
  const all = later ? laterItems() : libItems();
  let items = all.filter(byType(v.type, animeKeys()));
  if (!items.length) {
    box.innerHTML = '<p class="row-msg">' + (all.length ? tr('Aucun titre dans ce filtre.') : emptyMsg(later)) + '</p>'; // eslint-disable-line laststream/no-html-sink
    return;
  }
  const run = ++listRun;
  if ((v.sort === 'short' || v.avail) && !box.querySelector('[data-tile]')) box.innerHTML = '<p class="row-msg">' + tr('Chargement des titres…') + '</p>';
  items = await arrange(items, v);
  if (run !== listRun) return;
  box.innerHTML = '';
  if (!items.length) { box.innerHTML = '<p class="row-msg">' + tr('Rien de disponible maintenant dans ce filtre.') + '</p>'; return; }
  const PAGE = 60;
  const list = infiniteList({
    host: box,
    key: location.hash + '|' + state.libMode + '|' + v.type + '|' + v.sort + '|' + (v.avail ? 1 : 0) + (v.sort === 'manual' ? '|' + items.map((it) => it.key).join(',') : ''),
    restore: !!restore,
    load: async (page) => ({
      html: items.slice((page - 1) * PAGE, page * PAGE).map(listCell).join(''),
      done: page * PAGE >= items.length,
    }),
    after: (host) => {
      observeTiles(host);
      fillMissingPosters(items.slice(0, Math.max(PAGE, host.querySelectorAll('[data-tile]').length)));
      paintTileRatings(document);
      if (v.sort === 'short') paintDurations(host);
    },
  });
  armReorder(box);
  return list.ready;
}

function paintDurations(host: Element) {
  host.querySelectorAll<HTMLElement>('[data-tile]').forEach((el) => {
    const p = detailCache.get(el.dataset.tile as string);
    if (!p || el.querySelector('.lib-dur')) return;
    void p.then((raw) => {
      const min = runtimeOf(raw);
      if (!min || el.querySelector('.lib-dur')) return;
      const s = document.createElement('span');
      s.className = 'lib-dur';
      s.textContent = durLabel(min);
      (el.querySelector('.card-media') || el).appendChild(s);
    });
  });
}

function emptyMsg(later: boolean) {
  return later
    ? tr('Rien à regarder plus tard pour l’instant. Sur une fiche, touche le bouton horloge ; sur une affiche, clic droit, appui long ou touche L.')
    : tr('Ta bibliothèque est vide. Ajoute des films et séries depuis leur fiche (menu « … ») ou avec un clic droit / appui long sur une affiche.');
}

const SEEN_PAGE = 60;
async function seenViews(entries: WatchedTitle[]): Promise<SeenView[]> {
  const details = await Promise.all(entries.map(detailOf));
  return entries.map((t, i) => {
    const raw = details[i];
    const it = register(toItem(raw ? { ...raw, id: t.id } : { id: t.id, title: tr('Titre indisponible') }, t.type));
    return { t, it, total: t.type === 'tv' && raw ? Number(raw.number_of_episodes) || 0 : 0 };
  });
}

function seenCell({ t, it, total }: SeenView) {
  const opts: { watched: boolean; sub?: string; pct?: number } = { watched: t.type === 'movie' || isWatchedComplete(t, total) };
  if (t.type === 'tv') {
    opts.sub = watchedProgressLabel(t.watched, total);
    if (total) opts.pct = Math.min(100, Math.round((t.watched / total) * 100));
  }
  return posterCard(it, opts);
}

function seenCountLabel(n: number, type: string) {
  if (type === 'movie') return n === 0 ? tr('Aucun film vu') : n === 1 ? tr('1 film vu') : tr('{n} films vus', { n });
  if (type === 'tv') return n === 0 ? tr('Aucune série vue') : n === 1 ? tr('1 série vue') : tr('{n} séries vues', { n });
  return n === 0 ? tr('Aucun titre vu') : n === 1 ? tr('1 titre vu') : tr('{n} titres vus', { n });
}

let seenRun = 0;

export async function renderSeenPage(restore?: boolean): Promise<void> {
  const box = root.querySelector<HTMLElement>('#lib-grid');
  if (!box) return;
  if (stopReorder) { stopReorder(); stopReorder = null; }
  const v = state.libView;
  const all = userStore.watchedTitles().map((t) => ({ ...t, lastWatchedAt: effectiveWatchedAt(t.key, t.lastWatchedAt) }));
  const entries = all.filter(byType(v.type, animeKeys()));
  syncPills();
  const eyebrow = root.querySelector('.svc-eyebrow');
  if (eyebrow) eyebrow.textContent = seenCountLabel(entries.length, v.type);
  const sig = v.type + '|' + v.sort + '|' + entries.map((t) => t.key + ':' + t.watched + ':' + t.lastWatchedAt).join(',');
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  const run = ++seenRun;
  if (!entries.length) {
    box.innerHTML = '<p class="row-msg">' + (all.length ? tr('Aucun titre vu dans ce filtre.') : tr('Rien de vu pour l’instant. Les films et séries que tu marques comme vus, ou que tu termines, apparaissent ici, même hors de « Ma bibliothèque ».')) + '</p>';
    return;
  }
  if (!box.querySelector('[data-tile]')) box.innerHTML = '<p class="row-msg">' + tr('Chargement des titres…') + '</p>';
  const views = await seenViews(entries);
  if (run !== seenRun || box.dataset.sig !== sig) return;
  const cmp = compareWatched(v.sort as WatchedSort);
  const sorted = views
    .map((x) => ({ x, s: { lastWatchedAt: x.t.lastWatchedAt, name: x.it.name, year: x.it.year || '' } }))
    .sort((a, b) => cmp(a.s, b.s))
    .map((o) => o.x);
  const PAGE = SEEN_PAGE;
  box.innerHTML = '';
  const list = infiniteList({
    host: box,
    key: location.hash + '|seen|' + v.type + '|' + v.sort,
    restore: !!restore,
    load: async (page) => ({
      html: sorted.slice((page - 1) * PAGE, page * PAGE).map(seenCell).join(''),
      done: page * PAGE >= sorted.length,
    }),
    after: (host) => {
      observeTiles(host);
      fillMissingPosters(sorted.slice(0, Math.max(PAGE, host.querySelectorAll('[data-tile]').length)).map((x) => x.it));
      paintTileRatings(document);
    },
  });
  return list.ready;
}

function followRemoteOrder(mode: string) {
  if (state.libMode !== mode || !document.getElementById('lib-grid')) return;
  if (state.libView.sort === 'date') state.libView.sort = defaultSort(mode);
  if (state.libView.sort === 'manual') void renderLibraryPage();
}

export function showLibrary() {
  teardownFiche();
  state.kind = 'library';
  document.title = tr('Ma liste · Laststream');
  if (!MODES.includes(state.libMode)) state.libMode = 'later';
  const mode = state.libMode;
  if (state.libView.sort === 'date') state.libView.sort = defaultSort(mode);
  const eyebrow = mode === 'later' ? tr('Films et séries à voir bientôt, synchronisés avec Trakt ou Simkl') : mode === 'library' ? tr('Tes films et séries Laststream') : '';
  root.innerHTML = topBar(false) + // eslint-disable-line laststream/no-html-sink
    '<article class="svc-page" aria-labelledby="svc-title"><header class="svc-head svc-head-plain"><div class="svc-head-t">' +
    '<h1 class="svc-title" id="svc-title" tabindex="-1">' + tr('Ma liste') + '</h1><p class="svc-eyebrow">' + eyebrow + '</p>' +
    '<div class="lib-controls">' + controlsHTML() + '</div></div></header>' +
    (socialAvailable() ? '' : libraryDownloadsCardHTML()) +
    (mode === 'later' && channelsOn() ? '<div id="lib-videos"></div>' : '') +
    '<div class="lib-grid" id="lib-grid" data-nav></div></article>';
  syncPills();
  const videos = root.querySelector('#lib-videos');
  if (videos) void import('./channels/laterRow').then((m) => m.mountLaterVideos(videos), () => {});
  const auto = root.querySelector<HTMLInputElement>('[data-libauto]');
  if (auto) auto.addEventListener('change', () => setAutoRemove(auto.checked));
  const h1 = root.querySelector<HTMLElement>('#svc-title');
  if (h1) h1.focus({ preventScroll: true });
  if (sharingAvailable() && mode === 'library') loadVisibility().then((ok) => { if (ok && state.kind === 'library' && state.libMode === 'library') renderLibraryPage(); });
  renderLibraryPage(state.restoreY != null).then(() => applyRestore());
  if (mode !== 'watched') void loadOrders().then((changed) => { if (changed) followRemoteOrder(mode); });
}

onDataEvent((e) => {
  if (e.kind !== 'later' && e.kind !== 'library' && e.kind !== 'remote') return;
  if (state.kind !== 'library' || state.libMode === 'watched' || !root.querySelector('#lib-grid')) return;
  void renderLibraryPage();
});

onDataEvent((e) => {
  if (e.kind !== 'watched' && e.kind !== 'remote' && e.kind !== 'progress') return;
  if (state.kind !== 'library' || state.libMode !== 'watched' || !root.querySelector('#lib-grid')) return;
  void renderSeenPage();
});
