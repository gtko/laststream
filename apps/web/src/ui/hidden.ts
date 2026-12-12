/* Page « Titres masqués » (#/hidden) : la vue dédiée aux titres « Ne plus proposer » (réglages : « Gérer »).
 * Filtre, tri et compteurs en mémoire sur toute la liste ; la grille est rendue par pages (infiniteList, 60 tuiles).
 * Sélection par clic (OK sur TV), puis « Réafficher » traite tout le lot en un seul enregistrement. Profil enfant : page absente. */
import '../styles/hidden.css';
import { infiniteList, stopInfinite } from './infinite';
import { hiddenTitles, onHomeChange, restoreHidden, unhideTitles } from '../data/homeFilters';
import { hiddenCounts, hiddenView } from '../data/hiddenView';
import type { HiddenType, HiddenViewOptions } from '../data/hiddenView';
import type { HiddenEntry } from '../data/homeFilters';
import { isKidProfile } from '../data/auth';
import { isTvDevice } from './device';
import { ICON } from './icons';
import { IMG } from './constants';
import { register, toItem } from './catalog';
import { detailEl, toast } from './dom.js';
import { teardownFiche } from './fiche.js';
import { topBar } from './fragments';
import { SET_ICON } from './settings-ui';
import { state } from './state.js';
import { esc } from './util';
import { t as tr, tn } from '../i18n';

const PAGE = 60;
const tv = isTvDevice();
/** Sans survol (TV, écran tactile) : pas de bouton « Réafficher » par affiche, on coche puis on réaffiche le lot. */
const noHover = () => tv || (typeof matchMedia === 'function' && matchMedia('(hover: none)').matches);
/** Vue mémorisée pendant la session (filtre, tri, recherche) ; la sélection, elle, repart de zéro à chaque ouverture. */
const view: { type: HiddenType; sort: NonNullable<HiddenViewOptions['sort']>; query: string } = { type: 'all', sort: 'recent', query: '' };
const selected = new Set<string>();
const root = detailEl as HTMLElement;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector(sel) as T | null;
const qa = (sel: string) => root.querySelectorAll<HTMLElement>(sel);
/** Liste filtrée et triée affichée, pour « Tout sélectionner (filtre courant) ». */
let current: readonly HiddenEntry[] = [];

const kindOf = (key: string) => (key.startsWith('tv:') ? tr('Série') : tr('Film'));
const yearOf = (key: string) => {
  const it = state.byKey.get(key);
  return it && it.year ? it.year : '';
};

/** Tuile : affiche 2:3 avec case de sélection en coin et bouton « Réafficher » au survol, puis titre et « Film · 2024 ».
 * Sur TV, OK coche la tuile (le bouton du survol est sauté : REMOTE_SKIP). */
function tileHTML(h: HiddenEntry) {
  const k = esc(h.key);
  const t = esc(h.title);
  const on = selected.has(h.key);
  const kind = kindOf(h.key);
  const year = yearOf(h.key);
  return '<div class="hid-tile' + (on ? ' is-sel' : '') + '">' +
    '<button type="button" class="hid-card" data-tile="' + k + '" data-hid-sel="' + k + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
    '<span class="hid-media' + (h.poster ? '' : ' no-img') + '" aria-hidden="true">' +
    (h.poster ? '<img src="' + esc(IMG('w342', h.poster)) + '" alt="" loading="lazy" decoding="async">' : '<span class="hid-noimg">' + t + '</span>') +
    '<span class="hid-check">' + ICON.check + '</span></span>' +
    '<span class="hid-t">' + t + '</span>' +
    '<span class="hid-meta">' + kind + (year ? ' · ' + esc(String(year)) : '') + '</span></button>' +
    '<button type="button" class="hid-x" data-hid-unhide="' + k + '" aria-label="' + tr('Réafficher « {t} »', { t }) + '">' + SET_ICON.eye + '<span>' + tr('Réafficher') + '</span></button>' +
    '</div>';
}

/** Met la sélection d'une tuile à jour sans la redessiner. */
function paintSel(card: Element, on: boolean) {
  card.setAttribute('aria-pressed', on ? 'true' : 'false');
  const tile = card.closest('.hid-tile');
  if (tile) tile.classList.toggle('is-sel', on);
}

function updateBar() {
  const bar = q('#hid-bar');
  if (!bar) return;
  const n = selected.size;
  // Bureau et téléphone : la barre n'apparaît qu'avec une sélection. TV : toujours là au-dessus de la grille (« Tout sélectionner »).
  bar.hidden = n === 0 && !(tv && current.length > 0);
  root.querySelector('.hid-page')?.classList.toggle('is-selecting', n > 0);
  const label = bar.querySelector('[data-hid-n]');
  if (label) label.textContent = n ? tn(n, '{n} titre sélectionné', '{n} titres sélectionnés') : tr('OK pour cocher un titre');
  const bulk = bar.querySelector<HTMLElement>('[data-hid-bulk]');
  if (bulk) { bulk.textContent = tr('Réafficher ({size})', { size: n }); bulk.hidden = n === 0; }
  const clear = bar.querySelector<HTMLElement>('[data-hid-clear]');
  if (clear) clear.hidden = n === 0;
}

/** Compteurs des puces, résumé, bouton d'effacement de la recherche et état des puces de tri et de type. */
function paintControls(all: readonly HiddenEntry[]) {
  const counts = hiddenCounts(all, view.query);
  qa('[data-hid-count]').forEach((n) => { n.textContent = String(counts[n.dataset.hidCount as HiddenType]); });
  qa('[data-hid-type]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.hidType === view.type)));
  qa('[data-hid-sort]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.hidSort === view.sort)));
  const tools = q('.hid-tools');
  if (tools) tools.hidden = all.length === 0;
  const summary = q('#hid-summary');
  if (summary) {
    summary.textContent = !all.length ? '' : current.length === all.length
      ? tn(all.length, '{n} titre masqué', '{n} titres masqués')
      : tr('{length} sur {length2}', { length: current.length, length2: tn(all.length, '{n} titre masqué', '{n} titres masqués') });
  }
  const clear = q('[data-hid-qclear]');
  if (clear) clear.hidden = !view.query;
}

/** Affiche la liste filtrée : la grille repart de la première page ; les pages suivantes suivent le défilement. */
function renderGrid() {
  const grid = q('#hid-grid');
  if (!grid) return;
  const all = hiddenTitles();
  current = hiddenView(all, { query: view.query, type: view.type, sort: view.sort, yearOf });
  paintControls(all);
  updateBar();
  stopInfinite();
  grid.innerHTML = '';
  if (!all.length) {
    grid.innerHTML = '<div class="hid-empty">' + tr('<strong>Aucun titre masqué</strong>') +
      '<span>' + tr('« Ne plus proposer » (fiche d’un titre, menu contextuel) le retire de l’accueil ; il apparaît alors ici.') + '</span></div>';
    return;
  }
  if (!current.length) {
    grid.innerHTML = '<p class="row-msg">' + tr('Aucun titre masqué ne correspond à ces filtres.') + '</p>';
    return;
  }
  const list = current;
  infiniteList({
    host: grid,
    load: async (page) => {
      const slice = list.slice((page - 1) * PAGE, page * PAGE);
      // Les tuiles deviennent des titres connus : le menu contextuel (clic droit, appui long) les trouve.
      slice.forEach((h) => register(toItem({ id: Number(h.key.split(':')[1]), title: h.title, poster_path: h.poster }, h.key.startsWith('tv:') ? 'tv' : 'movie')));
      return { html: slice.map(tileHTML).join(''), done: page * PAGE >= list.length };
    },
  });
}

/** Réaffiche des titres : un seul enregistrement, puis un message avec annulation. */
function reveal(keys: string[]) {
  for (const k of keys) selected.delete(k);
  const removed = unhideTitles(keys);
  updateBar();
  if (!removed.length) return;
  toast(tn(removed.length, '{n} titre réaffiché', '{n} titres réaffichés'), {
    ms: 6000,
    action: { label: tr('Annuler'), run: () => { if (!restoreHidden(removed)) toast(tr('Liste pleine : impossible d’annuler')); } },
  });
}

/** Recale l'état visuel des tuiles affichées sur la sélection (sans redessiner la grille). */
function paintVisible() {
  qa('#hid-grid [data-hid-sel]').forEach((c) => paintSel(c, selected.has(c.dataset.hidSel as string)));
}

function onClick(e: Event) {
  const t = e.target instanceof Element ? e.target : null;
  if (!t || state.kind !== 'hidden' || !q('#hid-grid')) return;
  const type = t.closest<HTMLElement>('[data-hid-type]');
  if (type) { view.type = type.dataset.hidType as HiddenType; renderGrid(); return; }
  const sort = t.closest<HTMLElement>('[data-hid-sort]');
  if (sort) { view.sort = sort.dataset.hidSort as typeof view.sort; renderGrid(); return; }
  if (t.closest('[data-hid-qclear]')) {
    view.query = '';
    const input = q<HTMLInputElement>('#hid-q');
    if (input) { input.value = ''; input.focus(); }
    renderGrid();
    return;
  }
  const un = t.closest<HTMLElement>('[data-hid-unhide]');
  if (un) { reveal([un.dataset.hidUnhide as string]); return; }
  const card = t.closest<HTMLElement>('[data-hid-sel]');
  if (card) {
    const k = card.dataset.hidSel as string;
    if (selected.has(k)) selected.delete(k); else selected.add(k);
    paintSel(card, selected.has(k));
    updateBar();
    return;
  }
  if (t.closest('[data-hid-all]')) {
    for (const h of current) selected.add(h.key);
    paintVisible();
    updateBar();
    return;
  }
  if (t.closest('[data-hid-clear]')) {
    selected.clear();
    paintVisible();
    updateBar();
    return;
  }
  if (t.closest('[data-hid-bulk]') && selected.size) reveal([...selected]);
}

function onInput(e: Event) {
  const input = e.target instanceof Element ? (e.target as HTMLInputElement) : null;
  if (!input || !input.matches('#hid-q') || state.kind !== 'hidden') return;
  view.query = input.value;
  renderGrid();
}

root.addEventListener('click', onClick);
root.addEventListener('input', onInput);

// Une modification des titres masqués (ici, ou depuis le menu contextuel) redessine la page si elle est affichée.
onHomeChange(() => {
  if (!q('#hid-grid')) return;
  const keep = new Set(hiddenTitles().map((h) => h.key));
  for (const k of [...selected]) if (!keep.has(k)) selected.delete(k);
  renderGrid();
  updateBar();
});

export function showHidden() {
  if (isKidProfile()) return; // profil enfant : pas de titres masqués (le routeur refuse déjà la route)
  teardownFiche();
  state.kind = 'hidden';
  document.title = tr('Titres masqués · Laststream');
  selected.clear();
  root.innerHTML = topBar(false) + // eslint-disable-line laststream/no-html-sink -- textes serveur échappés par esc, gabarits fixes
    '<article class="svc-page hid-page" aria-labelledby="hid-title">' +
    '<header class="hid-head"><p class="svc-eyebrow">' + tr('Accueil et recommandations') + '</p>' +
    '<h1 class="hid-title" id="hid-title" tabindex="-1">' + tr('Titres masqués') + '</h1>' +
    '<p class="hid-intro">' + (noHover()
      ? tr('Ces titres ne sont plus proposés sur l’accueil. Coche ceux qui te manquent, puis réaffiche-les en une fois.')
      : tr('Ces titres ne sont plus proposés sur l’accueil. Sélectionne-les pour les réafficher en une fois, ou survole une affiche pour la réafficher seule.')) + '</p>' +
    '<p class="hid-summary" id="hid-summary" aria-live="polite"></p></header>' +
    '<div class="hid-tools">' +
    '<div class="search-form hid-search" role="search"><div class="search-bar"><label class="sr-only" for="hid-q">' + tr('Rechercher parmi les titres masqués') + '</label>' +
    '<span class="search-ico" aria-hidden="true">' + ICON.search + '</span>' +
    '<input id="hid-q" class="search-input" type="search" name="q" autocomplete="off" placeholder="' + tr('Rechercher un titre masqué…') + '" value="' + esc(view.query) + '">' +
    '<button type="button" class="search-clear" data-hid-qclear aria-label="' + tr('Effacer la recherche') + '" hidden>' + ICON.close + '</button></div></div>' +
    '<div class="pills hid-pills" data-nav role="group" aria-label="' + tr('Type') + '">' +
    '<button type="button" class="pill" data-hid-type="all">' + tr('Tout') + '<span class="hid-n" data-hid-count="all">0</span></button>' +
    '<button type="button" class="pill" data-hid-type="movie">' + tr('Films') + '<span class="hid-n" data-hid-count="movie">0</span></button>' +
    '<button type="button" class="pill" data-hid-type="tv">' + tr('Séries') + '<span class="hid-n" data-hid-count="tv">0</span></button></div>' +
    '<div class="pills hid-pills hid-sorts" data-nav role="group" aria-label="' + tr('Trier') + '">' +
    '<button type="button" class="pill" data-hid-sort="recent">' + tr('Masqués récemment') + '</button>' +
    '<button type="button" class="pill" data-hid-sort="title">' + tr('Titre A→Z') + '</button>' +
    '<button type="button" class="pill" data-hid-sort="year">' + tr('Année') + '</button></div></div>' +
    '<div class="hid-bar" id="hid-bar" role="toolbar" aria-label="' + tr('Actions sur la sélection') + '" data-nav hidden>' +
    '<span class="hid-bar-n" data-hid-n aria-live="polite"></span>' +
    '<button type="button" class="btn btn-primary btn-sm" data-hid-bulk hidden>' + tr('Réafficher (0)') + '</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-hid-all>' + tr('Tout sélectionner') + '</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-hid-clear hidden>' + tr('Annuler') + '</button></div>' +
    '<div class="hid-grid" id="hid-grid" data-nav></div>' +
    '</article>';
  const h1 = q('#hid-title');
  if (h1) h1.focus({ preventScroll: true });
  renderGrid();
  updateBar();
}
