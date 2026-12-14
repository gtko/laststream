/* Collections : tuiles paysage animées au survol, hub (#/collections), page d'un dossier (#/collection/{id}) et rangées
 * d'accueil (En vedette, Services de streaming, collections du jour).
 * Collections inspirées de Focale (MIT) et Kaptain. Le JSON (~900 Ko) est chargé à la demande. */
import { isKidProfile } from '../data/auth';
import { dailyArt, folderArt } from '../data/collections/art';
import {
  type Catalog, CREDIT, FOR_YOU_ID, SERVICES_CATEGORY, featuredFolders, folderById, loadCatalog, rotatingRows, searchCatalog, SERVICE_GENRES, serviceFolders, serviceGenreFolder,
} from '../data/collections/catalog';
import { type Folder, folderBackdrop, isSaga, type Media, newCtx, type ResolveCtx, resolveUntil, type SortKey, usableSources } from '../data/collections/engine';
import { featuredCollections, generatedFolder, type GenTile, rememberFeaturedCollections } from '../data/featured';
import { filterAvailable } from './avail';
import { register, toItem } from './catalog';
import { IMG, isTvLite, REDUCE, STILL, tvLiteBlurSrc } from './constants';
import { detailEl } from './dom';
import { teardownFiche } from './fiche';
import { svcError, topBar } from './fragments';
import { infiniteList } from './infinite';
import { state } from './state';
import { observeTiles, posterCard } from './tiles';
import { palette } from './typo';
import { esc } from './util';
import { t as tr, intlLocale } from '../i18n';
import { getRegion } from '../data/prefs';

const GIF_DELAY_MS = 150;
const HUB_PREVIEW = 12; // tuiles par catégorie dans la vue « Toutes »
const root = detailEl as HTMLElement;
/** Filtres du hub : catégorie choisie et recherche. */
interface HubState { category: string; query: string }
/** Grille d'un dossier : hôte, dossier, tri, type de titre, clé de mémoire du défilement, compteur. */
export interface FolderGridOpts {
  host: HTMLElement;
  folder: Folder;
  sort: string;
  media: string;
  key?: string;
  /** Vrai : aucun filtre de l'accueil (vus, masqués, « Seulement ce que je possède »). */
  all?: boolean;
  onCount?: (n: number, done: boolean, total: number, region?: string) => void;
  /** Résumé de la saga (collection TMDB), dès la première page. */
  onOverview?: (text: string) => void;
  /** Grille vide à cause des filtres : bouton « Tout afficher ». */
  onShowAll?: () => void;
  /** Grille vide parce que les sources n'ont pas répondu : bouton « Réessayer ». */
  onRetry?: () => void;
}
type GlobalOff = Window & { [GLOBAL_KEY]?: () => void };

// ---------- Tuiles ----------

/** Adresse d'un dossier : « Pour vous » ouvre nos recommandations. */
const folderHref = (f: Folder) => (f.id === FOR_YOU_ID ? '#/browse/ai' : '#/collection/' + f.id);

/**
 * Tuile paysage 16:9. Marque (service, chaîne, studio) : la couverture porte déjà le logo, pas de nom par-dessus.
 * Dossier avec surtitre (genres, sagas, acteurs…) : tuile dynamique, recomposée avec les fonds TMDB des titres du dossier
 * (remplis à l'approche de l'écran, voir fillDynTile) et le nom traduit ; les couvertures d'origine ont un titre anglais incrusté.
 * Le GIF n'est PAS dans le HTML : il n'est créé qu'au survol ou au focus (une seule tuile à la fois), jamais avec
 * prefers-reduced-motion ni ?still.
 */
export function folderTile(f: Folder, o?: { size?: 'm' | 'l' | 'xl'; href?: string }) {
  o = o || {};
  if (f.kicker) return dynTile(f, f.kicker, o.size || 'm', o.href);
  const pal = palette(f.title);
  const size = o.size || 'm';
  // La couverture (visuels Kaptain) contient déjà le logo : la surimpression ne sert que sans couverture (ou si elle casse).
  const logo = f.logo && !f.cover;
  return '<a class="ct ct-' + size + (logo ? ' has-logo' : '') + (f.brand ? ' is-brand' : '') + (f.cover ? '' : ' no-img') + '" href="' + esc(o.href || folderHref(f)) + '" data-go data-folder="' + esc(f.id) + '"' +
    (f.gif ? ' data-gif="' + esc(f.gif) + '"' : '') + (f.logo && f.cover ? ' data-logo="' + esc(f.logo) + '"' : '') + ' style="--c1:' + pal.c1 + ';--c2:' + pal.c2 + '" aria-label="' + esc(f.title) + '">' +
    '<span class="ct-media">' +
    (f.cover ? '<img class="ct-img" src="' + esc(f.cover) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">' : '') +
    '<span class="ct-shade" aria-hidden="true"></span>' +
    (logo ? '<img class="ct-logo" src="' + esc(f.logo) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">' : '') +
    '<span class="ct-name" aria-hidden="true">' + esc(f.title) + '</span>' +
    '</span></a>';
}

/** Tuile dynamique : dégradé palette et nom tout de suite, mosaïque de fonds TMDB ajoutée ensuite (fondu). */
function dynTile(...[f, kicker, size, href]: [f: Folder, kicker: string, size: string, href?: string]) {
  const pal = palette(f.title);
  return '<a class="ct ct-' + size + ' ct-gen ct-dyn" href="' + esc(href || folderHref(f)) + '" data-go data-folder="' + esc(f.id) + '" data-dyn' +
    ' style="--c1:' + pal.c1 + ';--c2:' + pal.c2 + '"><span class="ct-media">' +
    '<span class="gt-mosaic gt-n0" aria-hidden="true"></span><span class="ct-shade gt-shade" aria-hidden="true"></span>' +
    '<span class="gt-text"><span class="gt-kicker">' + esc(kicker) + '</span><span class="gt-title">' + esc(f.title) + '</span></span></span></a>';
}

// ---------- Tuiles dynamiques : fonds TMDB ----------

/** Pose la mosaïque (1 à 3 fonds tirés du jour) dans la tuile ; rien si le dossier n'a pas de fond. */
async function fillDynTile(tile: HTMLElement) {
  const id = tile.dataset.folder;
  if (!id) return;
  let folder: Folder | null | undefined;
  try {
    const cat = catalogRef || (catalogRef = await loadCatalog());
    folder = folderById(cat, id) || cat.art.get(id);
  } catch (_) { return; }
  if (!folder) return;
  const paths = dailyArt(folder.id, await folderArt(folder));
  const box = tile.querySelector('.gt-mosaic');
  if (!paths.length || !box || !tile.isConnected) return;
  box.className = 'gt-mosaic gt-n' + paths.length;
  box.innerHTML = paths.map((p, i) => genImg('gt-cell', IMG(i ? 'w300' : 'w780', p))).join(''); // eslint-disable-line laststream/no-html-sink -- adresses échappées par esc
  const first = box.querySelector('img');
  const on = () => tile.classList.add('is-art');
  if (!first || first.complete) on(); else { first.addEventListener('load', on, { once: true }); first.addEventListener('error', on, { once: true }); }
}

let dynIO: IntersectionObserver | null = null;
let dynQueued = false;
/** Observe les tuiles dynamiques pas encore vues ; chacune est remplie à l'approche de l'écran, une seule fois. */
function scanDynTiles() {
  dynQueued = false;
  document.querySelectorAll<HTMLElement>('.ct-dyn[data-dyn]:not([data-obs])').forEach((el) => {
    el.dataset.obs = '1';
    if (!('IntersectionObserver' in window)) { void fillDynTile(el); return; }
    if (!dynIO) {
      dynIO = new IntersectionObserver((entries) => {
        entries.forEach((e) => {
          if (!e.isIntersecting) return;
          dynIO!.unobserve(e.target);
          void fillDynTile(e.target as HTMLElement);
        });
      }, { rootMargin: '300px 300px' });
    }
    dynIO.observe(el);
  });
}
const queueScan = () => { if (!dynQueued) { dynQueued = true; requestAnimationFrame(scanDynTiles); } };

// ---------- GIF au survol / focus ----------

let gifTimer: ReturnType<typeof setTimeout> | null = null;
let gifTile: HTMLElement | null = null;

export function stopGif() {
  if (gifTimer) clearTimeout(gifTimer);
  gifTimer = null;
  if (gifTile) {
    gifTile.querySelectorAll('.ct-gif').forEach((n) => n.remove());
    gifTile.classList.remove('is-playing');
  }
  gifTile = null;
}

/** Charge et joue le GIF de la tuile ; remplace celui d'une autre tuile. */
function startGif(tile: HTMLElement) {
  if (REDUCE || STILL || isTvLite() || !tile || !tile.dataset.gif) return;
  if (gifTile === tile) return;
  stopGif();
  gifTile = tile;
  const img = document.createElement('img');
  img.className = 'ct-gif';
  img.alt = '';
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  img.addEventListener('load', () => { img.classList.add('is-on'); tile.classList.add('is-playing'); });
  img.src = tile.dataset.gif as string;
  const media = tile.querySelector('.ct-media');
  const shade = media && media.querySelector('.ct-shade');
  if (media) media.insertBefore(img, shade || null);
}

function scheduleGif(tile: HTMLElement) {
  if (REDUCE || STILL || isTvLite() || gifTile === tile) return;
  if (gifTimer) clearTimeout(gifTimer);
  gifTimer = setTimeout(() => { gifTimer = null; startGif(tile); }, GIF_DELAY_MS);
}

const tileOf = (n: EventTarget | null) => (n instanceof Element ? n.closest<HTMLElement>('.ct[data-gif]') : null);

/** Écouteurs globaux (un seul jeu : un rechargement de module remplace le précédent). */
const GLOBAL_KEY = '__ltCollectionsOff';
function listen(...[target, type, fn, opts]: [target: EventTarget, type: string, fn: (e: Event) => void, opts?: AddEventListenerOptions | boolean]) {
  target.addEventListener(type, fn, opts);
  return () => target.removeEventListener(type, fn, opts);
}
const gw = window as GlobalOff;
if (typeof gw[GLOBAL_KEY] === 'function') gw[GLOBAL_KEY]();
const offs: Array<() => void> = [];

offs.push(listen(document, 'mouseover', (e) => {
  const t = tileOf(e.target);
  if (t) scheduleGif(t);
}));
offs.push(listen(document, 'mouseout', (e) => {
  const t = tileOf(e.target);
  if (!t) return;
  const to = (e as MouseEvent).relatedTarget;
  if (to instanceof Node && t.contains(to)) return;
  stopGif();
}));
offs.push(listen(document, 'focusin', (e) => {
  const t = tileOf(e.target);
  if (t) scheduleGif(t);
  else if (gifTile || gifTimer) stopGif();
}));
offs.push(listen(document, 'focusout', (e) => {
  if (tileOf(e.target)) stopGif();
}));
offs.push(listen(window, 'scroll', () => { if (gifTile) stopGif(); }, { passive: true }));
if (typeof MutationObserver === 'function' && document.body) {
  const mo = new MutationObserver(queueScan);
  mo.observe(document.body, { childList: true, subtree: true });
  offs.push(() => { mo.disconnect(); if (dynIO) dynIO.disconnect(); dynIO = null; });
  queueScan();
}

// ---------- Images cassées ----------

let catalogRef: Catalog | null = null;

/** Couverture cassée : fond TMDB d'un titre du dossier, sinon dégradé et nom. */
async function coverFallback(img: HTMLImageElement) {
  const tile = img.closest<HTMLElement>('.ct');
  if (!tile) return;
  const media = tile.querySelector('.ct-media');
  const giveUp = () => { img.remove(); tile.classList.add('no-img'); };
  if (img.dataset.fb) { giveUp(); return; }
  img.dataset.fb = '1';
  tile.classList.remove('is-brand'); // le fond de repli n'a pas le logo de la marque : le nom (ou le logo seul) revient
  // Couverture cassée : le fond de repli n'a pas de logo, on le superpose.
  if (tile.dataset.logo && media && !tile.querySelector('.ct-logo')) {
    const shade = media.querySelector('.ct-shade');
    const logo = document.createElement('img');
    logo.className = 'ct-logo';
    logo.alt = '';
    logo.decoding = 'async';
    logo.referrerPolicy = 'no-referrer';
    logo.src = tile.dataset.logo;
    if (shade) shade.after(logo); else media.append(logo);
    tile.classList.add('has-logo');
  }
  const fid = tile.dataset.folder as string;
  const folder = catalogRef && (catalogRef.byId.get(fid) || catalogRef.art.get(fid));
  if (!folder || !media) { giveUp(); return; }
  const url = await folderBackdrop(folder);
  if (url && tile.isConnected) img.src = url;
  else giveUp();
}

offs.push(listen(document, 'error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement)) return;
  if (img.classList.contains('ct-img')) coverFallback(img);
  else if (img.classList.contains('ct-logo')) { const t = img.closest('.ct'); if (t) t.classList.remove('has-logo'); img.remove(); }
  else if (img.classList.contains('ct-gif')) img.remove();
  else if (img.classList.contains('gt-img')) img.remove(); // tuile générée : le dégradé palette reste
}, true));
gw[GLOBAL_KEY] = () => { offs.forEach((off) => off()); stopGif(); };

// ---------- Hub #/collections ----------

/**
 * Corps du hub : une section par catégorie (aperçu de HUB_PREVIEW tuiles en vue « Toutes »), ou la grille complète d'une
 * catégorie ou des résultats de recherche. Pur : prend le catalogue et l'état, rend du HTML.
 */
function hubBodyHTML(cat: Catalog, st: HubState) {
  const q = (st.query || '').trim();
  const groups = searchCatalog(cat, { category: st.category, query: q });
  const count = groups.reduce((n, g) => n + g.folders.length, 0);
  if (!count) {
    return '<p class="row-msg" role="status">' + tr('Aucune collection ne correspond à « {q} ».', { q: esc(q) }) + '</p>';
  }
  const preview = st.category === 'all' && !q;
  const sections = groups.map((g) => {
    const shown = preview ? g.folders.slice(0, HUB_PREVIEW) : g.folders;
    const more = preview && g.folders.length > shown.length
      ? '<button type="button" class="row-link ct-more" data-hubcat="' + esc(g.category.id) + '">' + tr('Voir les {length}', { length: g.folders.length }) + '</button>' : '';
    return '<section class="ct-sec" aria-labelledby="hc-' + esc(g.category.id) + '">' +
      '<h2 class="row-title" id="hc-' + esc(g.category.id) + '">' + esc(g.category.title) + '<span class="ct-n">' + g.folders.length + '</span>' + more + '</h2>' +
      '<div class="ct-grid" data-nav>' + shown.map((f) => folderTile(f)).join('') + '</div></section>';
  }).join('');
  return '<p class="sr-only" role="status" aria-live="polite">' + count + (count > 1 ? ' collections' : ' collection') + '</p>' + sections;
}

function hubPillsHTML(cat: Catalog, category: string) {
  const pill = (id: string, label: string) => '<button type="button" class="pill" data-hubcat="' + esc(id) + '" aria-pressed="' + String(category === id) + '">' + esc(label) + '</button>';
  return pill('all', tr('Toutes')) + cat.categories.map((c) => pill(c.id, c.title)).join('');
}

/** Rend le hub dans `root` (pastilles, recherche instantanée sauf `withSearch` faux, grilles) et branche ses événements. */
export function renderHub(root: Element | null, cat: Catalog, initial?: string, withSearch = true) {
  const st: HubState = { category: initial && cat.categories.some((c) => c.id === initial) ? initial : 'all', query: '' };
  catalogRef = cat; // les tuiles dynamiques y retrouvent leur dossier
  const box = root as Element;
  box.innerHTML = // eslint-disable-line laststream/no-html-sink -- textes échappés par esc
    '<div class="ct-tools">' + (withSearch ? '<label class="ct-search"><span class="sr-only">' + tr('Rechercher une collection') + '</span>' +
    '<input type="search" id="hub-q" placeholder="' + tr('Rechercher une collection, un studio, un acteur…') + '" autocomplete="off" spellcheck="false" enterkeyhint="search"></label>' : '') +
    '<div class="pills ct-pills" role="group" aria-label="' + tr('Catégories de collections') + '" data-nav id="hub-pills"></div></div>' +
    '<div id="hub-body"></div>' +
    '<p class="ct-credit">' + esc(CREDIT) + tr('. Données : TMDb.') + '</p>';
  const pills = box.querySelector('#hub-pills') as HTMLElement;
  const body = box.querySelector('#hub-body') as HTMLElement;
  const input = box.querySelector<HTMLInputElement>('#hub-q');
  const paint = () => {
    pills.innerHTML = hubPillsHTML(cat, st.category); // eslint-disable-line laststream/no-html-sink -- textes échappés par esc
    body.innerHTML = hubBodyHTML(cat, st); // eslint-disable-line laststream/no-html-sink -- textes échappés par esc
  };
  const select = (id: string) => {
    st.category = id;
    paint();
    const cur = pills.querySelector('[aria-pressed="true"]');
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest', inline: 'center' });
  };
  box.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-hubcat]') : null;
    if (!b) return;
    e.preventDefault();
    select(b.dataset.hubcat as string);
    if (b.classList.contains('ct-more')) window.scrollTo(0, 0);
    else { const again = pills.querySelector<HTMLElement>('[data-hubcat="' + b.dataset.hubcat + '"]'); if (again) again.focus({ preventScroll: true }); }
  });
  if (input) input.addEventListener('input', () => { st.query = input.value; body.innerHTML = hubBodyHTML(cat, st); }); // eslint-disable-line laststream/no-html-sink -- textes échappés par esc
  paint();
  return st;
}

export async function showCollections(initialCat?: string) {
  teardownFiche();
  const token = state.token;
  state.kind = 'collections';
  document.title = tr('Collections · Laststream');
  root.innerHTML = topBar(false) + '<article class="svc-page ct-page is-loading" aria-busy="true" tabindex="-1"><header class="svc-head svc-head-plain"><span class="sk sk-title"></span></header></article>'; // eslint-disable-line laststream/no-html-sink -- textes échappés par esc
  let cat: Catalog;
  try { cat = await loadCatalog(); } catch (_) {
    if (token === state.token) root.innerHTML = svcError(tr('Les collections n’ont pas pu être chargées.')); // eslint-disable-line laststream/no-html-sink -- textes échappés par esc
    return;
  }
  if (token !== state.token) return;
  catalogRef = cat;
  root.innerHTML = topBar(false) + // eslint-disable-line laststream/no-html-sink -- textes échappés par esc
    '<article class="svc-page ct-page" aria-labelledby="svc-title"><header class="svc-head svc-head-plain"><div class="svc-head-t">' +
    '<p class="svc-eyebrow">' + tr('Parcourir') + '</p><h1 class="svc-title" id="svc-title" tabindex="-1">' + tr('Collections') + '</h1></div></header>' +
    '<div class="ct-hub" id="ct-hub"></div></article>';
  renderHub(root.querySelector('#ct-hub') as HTMLElement, cat, initialCat);
  const h1 = root.querySelector<HTMLElement>('#svc-title');
  if (h1) h1.focus({ preventScroll: true });
}

// ---------- Grille de titres d'un dossier (page dossier et Découvrir) ----------

export const SORTS: Array<[string, string]> = [['default', tr('Sélection')], ['popularity', tr('Popularité')], ['rating', tr('Note')], ['recent', tr('Récents')]];

export function pillsHTML(...[attr, items, current, label]: [attr: string, items: ReadonlyArray<ReadonlyArray<string>>, current: string, label: string]) {
  return '<div class="pills" role="group" aria-label="' + esc(label) + '" data-nav>' +
    items.map(([v, l]) => '<button type="button" class="pill" data-' + attr + '="' + esc(v) + '" aria-pressed="' + String(v === current) + '">' + esc(l) + '</button>').join('') + '</div>';
}

let gridCtx: ResolveCtx | null = null;
/** Grille infinie des titres d'un dossier (fusion des sources, dédoublonnage et filtres de l'accueil dans le moteur). */
export function startFolderGrid(o: FolderGridOpts) {
  const token = state.token;
  if (gridCtx) gridCtx.cancelled = true; // la grille précédente abandonne ses requêtes en vol
  const ctx = newCtx({ sort: o.sort as SortKey, media: o.media as Media | 'all', all: o.all });
  gridCtx = ctx;
  let loaded = 0;
  o.host.innerHTML = '';
  const list = infiniteList({
    host: o.host,
    key: o.key || null,
    restore: !!o.key && state.restoreY != null,
    load: async (page) => {
      o.host.querySelectorAll<HTMLElement>('[data-tile]').forEach((el) => ctx.seen.add(el.dataset.tile as string));
      const res = await resolveUntil(o.folder, page, ctx);
      if (token !== state.token || ctx.cancelled) return { html: '', done: true };
      const items = await filterAvailable(res.items.map((r) => register(toItem(r, r.media_type))));
      loaded += items.length;
      if (ctx.overview && o.onOverview) o.onOverview(ctx.overview);
      if (o.onCount) o.onCount(loaded, res.done, ctx.total, ctx.region);
      return { html: items.map((it) => posterCard(it)).join(''), done: res.done, advance: res.advance };
    },
    after: (host) => observeTiles(host),
  });
  list.ready.then(() => {
    if (token !== state.token || ctx.cancelled || o.host.querySelector('[data-tile]')) return;
    const end = o.host.nextElementSibling;
    if (end && end.classList.contains('inf')) (end as HTMLElement).hidden = true; // pas de « Fin de la liste » sous une liste vide
    o.host.insertAdjacentHTML('beforeend', emptyStateHTML(ctx, !!o.onShowAll, !!o.onRetry)); // eslint-disable-line laststream/no-html-sink -- textes traduits, sans donnée externe
    const btn = o.host.querySelector<HTMLElement>('[data-cf-empty]');
    if (!btn) return;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      if (btn.dataset.cfEmpty === 'all') o.onShowAll?.();
      else o.onRetry?.();
    });
  });
  return list;
}

const ICON_HIDDEN = '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c5 0 9 4.5 10 7a13 13 0 0 1-2.6 3.7M6.6 6.6C4.3 8 2.7 10.2 2 12c1 2.5 5 7 10 7a10 10 0 0 0 4.4-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
const ICON_RETRY = '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/></svg>';
const ICON_FILM = '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/></svg>';

/**
 * État vide d'une grille de dossier : on dit pourquoi elle est vide. Sources en panne → « Réessayer » ; titres retirés par
 * les filtres de l'accueil (déjà vus, masqués, absents des serveurs) → « Tout afficher » ; sinon, vraiment rien.
 */
export function emptyStateHTML(ctx: Pick<ResolveCtx, 'failed' | 'hidden'>, canShowAll: boolean, canRetry: boolean): string {
  const box = (icon: string, title: string, text: string, btn: string) =>
    '<div class="cf-empty" role="status"><span class="cf-empty-ic" aria-hidden="true">' + icon + '</span>' +
    '<p class="cf-empty-t">' + title + '</p><p class="cf-empty-d">' + text + '</p>' + btn + '</div>';
  const button = (kind: string, label: string) => '<button type="button" class="btn btn-primary cf-empty-btn" data-cf-empty="' + kind + '">' + label + '</button>';
  if (ctx.hidden > 0 && canShowAll) {
    return box(ICON_HIDDEN, ctx.hidden > 1 ? tr('{n} titres masqués', { n: ctx.hidden.toLocaleString(intlLocale()) }) : tr('Un titre masqué'),
      tr('Tu les as déjà vus, masqués, ou ils ne sont pas sur tes serveurs.'), button('all', tr('Tout afficher')));
  }
  if (ctx.failed > 0 && canRetry) {
    return box(ICON_RETRY, tr('Cette collection n’a pas pu être chargée'), tr('Le catalogue ne répond pas pour le moment.'), button('retry', tr('Réessayer')));
  }
  return box(ICON_FILM, tr('Rien à voir ici pour le moment'), tr('Aucun titre sorti dans cette collection pour ton pays.'), '');
}

// ---------- Page d'un dossier #/collection/{id} ----------

const nTitres = (n: number) => n.toLocaleString(intlLocale()) + (n > 1 ? ' titres' : ' titre');

/** « · catalogue des États-Unis » quand le service n'existe pas dans le pays de l'utilisateur (voir catalogRegion). */
function regionNote(region: string | undefined): string {
  if (!region || region === getRegion().code) return '';
  let name = region;
  try { name = new Intl.DisplayNames([intlLocale()], { type: 'region' }).of(region) || region; } catch (_) { /* nom du pays indisponible : code */ }
  return ' · ' + tr('catalogue : {pays}', { pays: name });
}

/** Collection générée d'une personne (`gen-cast-500`, `gen-crew-500`) : sa page #/person/{id}, rangée par rangées. */
export function personHref(id: string): string | null {
  const m = /^gen-(?:cast|crew)-(\d{1,9})$/.exec(id);
  return m ? '#/person/' + m[1] : null;
}

/** Logo du dossier en tête de page : pas pour les dossiers recomposés, dont le logo Kaptain est en anglais (« GAME SHOWS »). */
const headLogo = (f: Folder): string => (f.kicker ? '' : f.logo || '');
/** Genres proposés sur la page d'un dossier : seulement pour les services, et ceux qu'il peut servir. */
function serviceGenres(folder: Folder, categoryId: string | undefined) {
  return categoryId === SERVICES_CATEGORY ? SERVICE_GENRES.filter(([k]) => !!serviceGenreFolder(folder, k)) : [];
}

const genreFolder = (folder: Folder, genre: string): Folder => (genre !== 'all' && serviceGenreFolder(folder, genre)) || folder;

type PillState = { sort: string; media: string; genre: string };
const PILLS: ReadonlyArray<readonly ['cfsort' | 'cfgenre' | 'cfmedia', keyof PillState]> = [['cfsort', 'sort'], ['cfgenre', 'genre'], ['cfmedia', 'media']];
/** Applique la pastille cliquée (tri, genre ou type) ; rend son attribut data-. */
function applyPill(hist: PillState, b: HTMLElement): string {
  for (const [attr, key] of PILLS) {
    const v = b.dataset[attr];
    if (v) { hist[key] = v; return attr; }
  }
  return 'cfmedia';
}

/** Compteur sous le titre ; rien quand la grille est vide (son état vide explique déjà pourquoi). */
function countText(n: number, done: boolean, total: number, region?: string): string {
  if (done && !n) return '';
  return (done ? nTitres(n) : (total > n ? tr('Environ {total}', { total: nTitres(total) }) : tr('{n} et plus', { n: nTitres(n) }))) + regionNote(region);
}

/** En-tête d'une page de dossier : fond, fil d'Ariane (catégorie, ou « En vedette » pour un dossier généré), logo ou titre, compteur, résumé. */
function folderHeadHTML(folder: Folder, crumb: 'featured' | { id: string; title: string } | null | undefined): string {
  const bg = folder.hero || folder.cover || '';
  const pal = palette(folder.title);
  const logo = headLogo(folder);
  let eyebrow = '';
  if (crumb === 'featured') eyebrow = '<p class="svc-eyebrow"><a href="#/" data-go>' + tr('En vedette') + '</a></p>';
  else if (crumb) eyebrow = '<p class="svc-eyebrow"><a href="#/collections/' + esc(crumb.id) + '" data-go>' + esc(crumb.title) + '</a></p>';
  return '<header class="cf-head' + (bg ? '' : ' no-bg') + '" style="--c1:' + pal.c1 + ';--c2:' + pal.c2 + '">' +
    (bg ? '<img class="cf-bg" src="' + esc(bg) + '" alt="" decoding="async" referrerpolicy="no-referrer">' : '') +
    '<span class="cf-shade" aria-hidden="true"></span>' +
    '<div class="cf-in">' + eyebrow +
    (logo ? '<img class="cf-logo" src="' + esc(logo) + '" alt="" referrerpolicy="no-referrer">' : '') +
    '<h1 class="svc-title cf-title' + (logo ? ' sr-only' : '') + '" id="svc-title" tabindex="-1">' + esc(folder.title) + '</h1>' +
    '<p class="cf-count" id="cf-count" role="status" aria-live="polite"></p>' +
    '<p class="cf-desc" id="cf-desc" hidden></p>' +
    '</div></header>';
}

/** Fond ou logo cassé : on retire l'image (dégradé de la palette, titre en texte). Puis focus sur le titre. */
function wireFolderHead(): void {
  const head = root.querySelector('.cf-head') as HTMLElement;
  const bgImg = root.querySelector('.cf-bg');
  if (bgImg) bgImg.addEventListener('error', () => { bgImg.remove(); head.classList.add('no-bg'); }, { once: true });
  const logo = root.querySelector('.cf-logo');
  if (logo) logo.addEventListener('error', () => { logo.remove(); (root.querySelector('#svc-title') as HTMLElement).classList.remove('sr-only'); }, { once: true });
  const h1 = root.querySelector<HTMLElement>('#svc-title');
  if (h1) h1.focus({ preventScroll: true });
}

export async function showCollection(id: string) {
  const person = personHref(id);
  if (person) { location.replace(person); return; }
  teardownFiche();
  const token = state.token;
  state.kind = 'collection';
  root.innerHTML = topBar(false) + '<article class="svc-page ct-page is-loading" aria-busy="true" tabindex="-1"><header class="svc-head svc-head-plain"><span class="sk sk-title"></span></header></article>'; // eslint-disable-line laststream/no-html-sink -- textes échappés par esc
  let cat: Catalog;
  try { cat = await loadCatalog(); } catch (_) {
    if (token === state.token) root.innerHTML = svcError(tr('Les collections n’ont pas pu être chargées.')); // eslint-disable-line laststream/no-html-sink -- textes échappés par esc
    return;
  }
  if (token !== state.token) return;
  catalogRef = cat;
  if (id === FOR_YOU_ID) { location.replace('#/browse/ai'); return; }
  let folder = folderById(cat, id);
  const generated = !folder && id.startsWith('gen-');
  if (generated) {
    try { folder = await generatedFolder(id); } catch (_) { folder = null; }
    if (token !== state.token) return;
  }
  if (!folder) { root.innerHTML = svcError(tr('Collection introuvable.')); return; } // eslint-disable-line laststream/no-html-sink -- textes échappés par esc
  const category = generated ? null : cat.catOf.get(id);
  const genres = serviceGenres(folder, category?.id);
  const hasMovie = usableSources(folder, 'movie').length > 0;
  const hasTv = usableSources(folder, 'tv').length > 0;
  document.title = tr('{title} · Laststream', { title: folder.title });
  const hist = { sort: 'default', media: 'all', genre: 'all' };
  // Une saga se montre en entier (films déjà vus compris) ; ailleurs, les filtres de l'accueil jusqu'à « Tout afficher ».
  let showAll = isSaga(folder);
  root.innerHTML = topBar(false) + // eslint-disable-line laststream/no-html-sink -- textes échappés par esc
    '<article class="svc-page ct-page" aria-labelledby="svc-title">' + folderHeadHTML(folder, generated ? 'featured' : category) +
    '<div class="cf-tools" id="cf-tools"></div>' +
    '<div class="lib-grid" id="cf-grid" data-nav></div></article>';
  wireFolderHead();
  const tools = root.querySelector('#cf-tools') as HTMLElement;
  const grid = root.querySelector('#cf-grid') as HTMLElement;
  const count = root.querySelector('#cf-count') as HTMLElement;
  const desc = root.querySelector('#cf-desc') as HTMLElement;
  const shown = folder;
  const paintTools = () => {
    tools.innerHTML = (hasMovie && hasTv ? pillsHTML('cfmedia', [['all', tr('Tout')], ['movie', tr('Films')], ['tv', tr('Séries')]], hist.media, tr('Type de titre')) : '') + // eslint-disable-line laststream/no-html-sink -- textes échappés par esc
      pillsHTML('cfsort', SORTS, hist.sort, tr('Trier par')) +
      (genres.length ? pillsHTML('cfgenre', [['all', tr('Tous les genres')], ...genres.map(([k, l]) => [k, l])], hist.genre, tr('Genre')) : '');
  };
  const run = () => {
    count.textContent = '';
    startFolderGrid({
      host: grid, folder: genreFolder(shown, hist.genre), sort: hist.sort, media: hist.media,
      key: location.hash + '|' + hist.sort + '|' + hist.media + '|' + hist.genre + (showAll ? '|all' : ''),
      all: showAll,
      onCount: (n, done, total, region) => { count.textContent = countText(n, done, total, region); },
      onOverview: (text) => { if (desc.hidden) { desc.textContent = text; desc.hidden = false; } },
      onShowAll: () => { showAll = true; run(); },
      onRetry: () => run(),
    });
  };
  tools.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-cfsort],[data-cfmedia],[data-cfgenre]') : null;
    if (!b) return;
    e.preventDefault();
    const attr = applyPill(hist, b);
    paintTools();
    const again = tools.querySelector<HTMLElement>('[aria-pressed="true"][data-' + attr + ']');
    if (again) again.focus({ preventScroll: true });
    run();
  });
  paintTools();
  run();
}

// ---------- Accueil ----------

const rowSection = (...[id, title, inner, link]: [id: string, title: string, inner: string, link?: string]) =>
  '<section class="row-section" id="' + id + '" aria-labelledby="h-' + id + '"><h2 class="row-title" id="h-' + id + '">' + esc(title) + (link || '') + '</h2>' + inner + '</section>';
const rowLink = (href: string, label: string) => ' <a class="row-link" href="' + esc(href) + '" data-go>' + esc(label) + '</a>';

const GEN_KICKER: Record<string, string> = { cast: tr('Acteur'), crew: tr('Réalisateur'), keyword: tr('Thème'), classic: tr('Classique'), decade: tr('Décennie') };
const genImg = (cls: string, url: string) => '<img class="gt-img ' + cls + '" src="' + esc(url) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">';

/**
 * Tuile large d'une collection générée (TMDB) : personne = fond flouté + portrait détouré à droite ; thème, classique,
 * décennie = mosaïque de fonds. Le dégradé palette reste visible si une image casse (gt-img retiré sur erreur).
 */
export function genTile(t: Pick<GenTile, 'id' | 'title' | 'portrait' | 'subtitle'> & { kind: string; kicker?: string; backdrops?: string[] }) {
  const pal = palette(t.title);
  const kind = GEN_KICKER[t.kind] ? t.kind : 'keyword';
  const kicker = t.kicker || GEN_KICKER[kind];
  const bds = (t.backdrops || []).filter(Boolean).slice(0, 3);
  let art: string;
  if (kind === 'cast' || kind === 'crew') {
    art = (bds[0] ? genImg('gt-bg', tvLiteBlurSrc(bds[0])) : '') + (t.portrait ? genImg('gt-portrait', t.portrait) : '');
  } else {
    art = '<span class="gt-mosaic gt-n' + bds.length + '">' + bds.map((u) => genImg('gt-cell', u)).join('') + '</span>';
    if (kind === 'decade') {
      const m = /\d{4}|\d{2}/.exec(t.title);
      if (m) art += '<span class="gt-year" aria-hidden="true">' + esc(m[0].slice(-2)) + 's</span>';
    }
  }
  return '<a class="ct ct-xl ct-gen ct-gen-' + kind + '" href="' + esc(personHref(t.id) || '#/collection/' + t.id) + '" data-go data-folder="' + esc(t.id) + '" style="--c1:' + pal.c1 + ';--c2:' + pal.c2 +
    '" aria-label="' + esc(kicker + ' : ' + t.title) + '"><span class="ct-media">' + art + '<span class="ct-shade gt-shade" aria-hidden="true"></span>' +
    '<span class="gt-text" aria-hidden="true"><span class="gt-kicker">' + esc(kicker) + '</span><span class="gt-title">' + esc(t.title) + '</span>' +
    (t.subtitle ? '<span class="gt-sub">' + esc(t.subtitle) + '</span>' : '') + '</span></span></a>';
}

/**
 * « En vedette » : collections générées depuis TMDB (acteurs, réalisateurs, thèmes, classiques, décennie), tirées chaque jour
 * (featured.ts). Si rien n'est disponible, l'ancienne collection (SPOTLIGHTS, visuels versionnés) prend le relais.
 */
export async function renderFeatured(now = new Date()) {
  if (isKidProfile()) return false;
  try {
    const picks = await featuredCollections({ now });
    let tiles = picks.map(genTile);
    if (!tiles.length) {
      const cat = await loadCatalog();
      catalogRef = cat;
      tiles = featuredFolders(cat, now).map((f) => folderTile(f, { size: 'xl' }));
    }
    const slot = document.getElementById('feat-slot');
    if (!slot || !tiles.length || state.status !== 'ready') return false;
    slot.innerHTML = rowSection('vedette', tr('En vedette'), '<div class="row ct-row ct-row-xl" data-nav>' + tiles.join('') + '</div>'); // eslint-disable-line laststream/no-html-sink -- textes échappés par esc
    if (picks.length) rememberFeaturedCollections(picks, now);
    return true;
  } catch (_) { return false; }
}

/** Services de streaming (22 tuiles) puis rangées de collections du jour. Faux si le catalogue est indisponible : l'ancienne rangée prend le relais. */
export async function renderHomeCollections(now?: Date) {
  if (isKidProfile()) return false;
  try {
    const cat = await loadCatalog();
    catalogRef = cat;
    const svcSlot = document.getElementById('svc-slot');
    if (!svcSlot || state.status !== 'ready') return false;
    const svcs = serviceFolders(cat);
    if (svcs.length) {
      const all = '<a class="ct ct-m ct-all" href="#/collections" data-go aria-label="' + tr('Toutes les collections') + '"><span class="ct-media"><span class="ct-all-in">' + tr('<b>Toutes les collections</b>') + '<i aria-hidden="true">→</i></span></span></a>';
      svcSlot.innerHTML = rowSection('services', tr('Services de streaming'), // eslint-disable-line laststream/no-html-sink -- textes échappés par esc
        '<div class="row ct-row" data-nav>' + svcs.map((f) => folderTile(f)).join('') + all + '</div>',
        rowLink('#/collections/' + SERVICES_CATEGORY, tr('Tout voir')) + rowLink('#/services', tr('Nouveautés par service')));
    }
    const colSlot = document.getElementById('col-slot');
    if (colSlot) {
      colSlot.innerHTML = rotatingRows(cat, now).map((r) => rowSection('col-' + r.category.id, r.category.title, // eslint-disable-line laststream/no-html-sink -- textes échappés par esc
        '<div class="row ct-row" data-nav>' + r.folders.map((f) => folderTile(f)).join('') + '</div>',
        rowLink('#/collections/' + r.category.id, tr('Tout voir')))).join('');
    }
    return svcs.length > 0;
  } catch (_) { return false; }
}
