/* Bibliothèque d'un ami (#/friend/<pid>, ODY-222) : tous ses titres partagés en grille, avec recherche, filtres Films / Séries,
 * tri, vues « en commun » et « pas encore vus par moi », badges, « Ajouter à ma bibliothèque » et « Envoyer ». Ouverte depuis le
 * menu ⋯ de la fiche de l'ami et son onglet Bibliothèque. Le serveur ne renvoie que les titres que l'ami rend visibles
 * (réglage « Ma bibliothèque ») ; recherche, tri et filtres se font ici sur la liste chargée. */
import '../styles/friendLibrary.css';
import { isKidProfile, isServerMode } from '../data/auth';
import { applyView, countsOf, DEFAULT_VIEW, usable } from '../data/friendLibraryView';
import * as store from '../data/socialStore';
import { getFriendLibrary } from '../data/socialV2Api';
import { posterPathOf } from '../data/serverUserStore';
import { userStore } from '../data/userStore';
import { register, toItem } from './catalog';
import { detailEl, toast } from './dom.js';
import { teardownFiche } from './fiche.js';
import { topBar } from './fragments.js';
import { stopInfinite } from './infinite';
import { directPlayRequest } from './playRequest';
import { openShareDialog } from './socialHooks.js';
import { playDirect } from './sources-ui';
import { state } from './state.js';
import { observeTiles, posterCard } from './tiles';
import { esc } from './util';
import { t as tr } from '../i18n';
import type { FriendLibView } from '../data/friendLibraryView';
import type { LibraryItem } from '../data/socialV2Api';
import type { Json } from '../data/lt';

type Lib = { status: 'loading' | 'ok' | 'error' | 'gone'; items: LibraryItem[] };
const root = detailEl as HTMLElement;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector(sel) as T | null;

const PAGE = 100; // maximum accepté par le serveur
const MAX_ITEMS = 1000;
const CHUNK = 60;

let fl: { pid: string; name: string; lib: Lib; view: FriendLibView; shown: number; seq: number } = { pid: '', name: '', lib: { status: 'loading', items: [] }, view: { ...DEFAULT_VIEW }, shown: CHUNK, seq: 0 };

const ctx = () => ({ have: (k: string) => userStore.inLibrary(k), seen: (k: string) => userStore.watchedTitle(k) !== null });

const itemOf = (x: LibraryItem) => {
  const type = x.type === 'series' ? 'tv' : 'movie';
  const raw: Json = { id: x.tmdbId, poster_path: posterPathOf(x.poster) };
  raw[type === 'tv' ? 'name' : 'title'] = x.title;
  return register(toItem(raw, type));
};

/** Nom affiché d'un ami, d'après le store social (le pid seul n'est pas lisible). */
function nameOfPid(pid: string) {
  const s = store.getState();
  const f = s.friends.find((x) => x.pid === pid) || s.household.find((x) => x.pid === pid);
  return f ? f.nickname || f.handle.name : tr('Un ami');
}

function unavailable(title: string) {
  return topBar(false) + '<article class="svc-page soc-page"><header class="svc-head svc-head-plain"><div class="svc-head-t"><h1 class="svc-title" id="svc-title" tabindex="-1">' + esc(title) + '</h1></div></header>' +
    '<div class="soc-body"><p class="row-msg">' + (isKidProfile() ? tr('Cette page n’est pas disponible sur un profil enfant.') : tr('Connecte-toi à un compte Laststream pour utiliser les fonctions sociales.')) + '</p></div></article>';
}

function tileHTML(x: LibraryItem) {
  const it = itemOf(x);
  const k = esc(it.key);
  const c = ctx();
  const have = c.have(it.key);
  const seen = c.seen(it.key);
  const badge = have ? '<span class="fl-badge is-common">' + tr('En commun') + '</span>' : seen ? '<span class="fl-badge">' + tr('Déjà vu') + '</span>' : '';
  return '<div class="soc-tile fl-tile" data-fr-key="' + k + '"><div class="fl-media">' + posterCard(it) + badge + '</div>' +
    '<div class="soc-tile-acts"><button type="button" class="btn btn-ghost btn-sm" data-fr-play="' + k + '">' + tr('Lire') + '</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-fr-save="' + k + '"' + (have ? ' disabled' : '') + '>' + (have ? tr('Dans ma bibliothèque') : tr('Ajouter à ma bibliothèque')) + '</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-fr-send="' + k + '">' + tr('Envoyer') + '</button></div></div>';
}

function pill(...[attr, value, label, count, on]: [attr: string, value: string, label: string, count: number | null, on: boolean]) {
  return '<button type="button" class="pill" ' + attr + '="' + value + '" aria-pressed="' + on + '">' + esc(label) + (count != null ? ' · ' + count : '') + '</button>';
}

function headHTML() {
  const n = usable(fl.lib.items).length;
  const common = fl.lib.status === 'ok' ? countsOf(fl.lib.items, ctx()).common : 0;
  const sub = fl.lib.status === 'ok' && n ? tr('{n} titre', { n }) + (n > 1 ? 's' : '') + (common ? ' ' + tr('· {common} déjà dans ta bibliothèque', { common }) : '') : '';
  return '<p class="svc-eyebrow">' + tr('Bibliothèque partagée') + '</p><h1 class="svc-title" id="svc-title" tabindex="-1">' + tr('Bibliothèque de {name}', { name: esc(fl.name) }) + '</h1>' +
    (sub ? '<p class="fl-sub" id="fl-sub">' + esc(sub) + '</p>' : '<p class="fl-sub" id="fl-sub" hidden></p>');
}

function controlsHTML() {
  const c = countsOf(fl.lib.items, ctx());
  const v = fl.view;
  return '<div class="fl-bar"><label class="fl-search"><span class="sr-only">' + tr('Rechercher dans sa bibliothèque') + '</span>' +
    '<input type="search" id="fl-q" placeholder="' + tr('Rechercher dans sa bibliothèque') + '" autocomplete="off" value="' + esc(v.q) + '"></label>' +
    '<div class="pills" role="group" aria-label="' + tr('Filtrer par type') + '">' + pill('data-fl-type', 'all', tr('Tout'), c.all, v.type === 'all') +
    pill('data-fl-type', 'movie', tr('Films'), c.movie, v.type === 'movie') + pill('data-fl-type', 'tv', tr('Séries'), c.tv, v.type === 'tv') + '</div>' +
    '<label class="fl-sort">' + tr('Trier') + ' <select id="fl-sort"><option value="recent"' + (v.sort === 'recent' ? ' selected' : '') + '>' + tr('Ajoutés récemment') + '</option>' +
    '<option value="az"' + (v.sort === 'az' ? ' selected' : '') + '>' + tr('Titre A → Z') + '</option><option value="za"' + (v.sort === 'za' ? ' selected' : '') + '>' + tr('Titre Z → A') + '</option></select></label></div>' +
    '<div class="pills fl-modes" role="group" aria-label="' + tr('Vues rapides') + '">' + pill('data-fl-mode', 'common', tr('En commun avec moi'), c.common, v.mode === 'common') +
    pill('data-fl-mode', 'unseen', tr('Pas encore vus par moi'), c.unseen, v.mode === 'unseen') + '</div>';
}

function gridHTML() {
  const rows = applyView(fl.lib.items, fl.view, ctx());
  if (!rows.length) {
    const filtered = fl.view.q.trim() || fl.view.type !== 'all' || fl.view.mode !== 'all';
    return '<div class="fl-empty row-msg" role="status"><p>' + (filtered ? tr('Aucun résultat. Essaie un autre titre ou retire un filtre.') : tr('Rien à voir ici pour l’instant.')) + '</p>' +
      (filtered ? '<button type="button" class="btn btn-ghost" data-fl-reset>' + tr('Réinitialiser') + '</button>' : '') + '</div>';
  }
  const shown = rows.slice(0, fl.shown).map(tileHTML).join('');
  const more = rows.length > fl.shown ? '<div class="fl-more"><button type="button" class="btn btn-ghost" data-fl-more>' + tr('Afficher plus ({v})', { v: (rows.length - fl.shown) }) + '</button></div>' : '';
  return shown + more;
}

function paintGrid() {
  const grid = q('#fl-grid');
  if (!grid) return;
  grid.innerHTML = gridHTML(); // eslint-disable-line laststream/no-html-sink -- textes serveur échappés par esc, gabarits fixes
  observeTiles(grid);
}

function paintBody() {
  const body = q('#fl-body');
  const head = q('#fl-head');
  if (!body || !head) return;
  head.innerHTML = headHTML(); // eslint-disable-line laststream/no-html-sink -- textes serveur échappés par esc, gabarits fixes
  const l = fl.lib;
  if (l.status === 'loading') { body.innerHTML = '<p class="row-msg" role="status">' + tr('Chargement…') + '</p>'; return; }
  if (l.status === 'error') {
    body.innerHTML = '<p class="row-msg" role="alert">' + tr('Bibliothèque indisponible.') + ' <button type="button" class="btn btn-ghost" data-fl-retry>' + tr('Réessayer') + '</button></p>';
    return;
  }
  if (l.status === 'gone') { body.innerHTML = '<p class="row-msg">' + tr('Cette bibliothèque n’est pas partagée avec toi.') + '</p>'; return; }
  if (!usable(l.items).length) { body.innerHTML = '<p class="row-msg">' + tr('{name} n’a rien partagé avec toi pour l’instant.', { name: esc(fl.name) }) + '</p>'; return; } // eslint-disable-line laststream/no-html-sink -- textes serveur échappés par esc, gabarits fixes
  body.innerHTML = controlsHTML() + '<div class="lib-grid soc-grid" id="fl-grid" data-nav></div>'; // eslint-disable-line laststream/no-html-sink -- textes serveur échappés par esc, gabarits fixes
  paintGrid();
}

/** Charge toutes les pages (100 titres par appel, 1000 au plus) : la recherche et le tri travaillent sur la liste entière. */
async function load(pid: string) {
  const seq = ++fl.seq;
  const items: LibraryItem[] = [];
  try {
    for (let offset = 0; offset < MAX_ITEMS; offset += PAGE) {
      const res = await getFriendLibrary(pid, { limit: PAGE, offset });
      const got = (res && res.items) || [];
      items.push(...got);
      if (!got.length || offset + got.length >= (res.total ?? 0)) break;
    }
  } catch (err) {
    if (seq !== fl.seq) return;
    fl.lib = { status: (err as { status?: number } | null)?.status === 404 ? 'gone' : 'error', items: [] };
    paintBody();
    return;
  }
  if (seq !== fl.seq) return;
  fl.lib = { status: 'ok', items };
  paintBody();
}

export function showFriendLibrary(pid: string) {
  teardownFiche();
  stopInfinite();
  state.kind = 'friend';
  const name = nameOfPid(pid);
  document.title = tr('Bibliothèque de {name} · Laststream', { name });
  if (!isServerMode() || isKidProfile()) { root.innerHTML = unavailable(name); return; } // eslint-disable-line laststream/no-html-sink -- textes serveur échappés par esc, gabarits fixes
  fl = { pid, name, lib: { status: 'loading', items: [] }, view: { ...DEFAULT_VIEW }, shown: CHUNK, seq: fl.seq };
  root.innerHTML = topBar(false) + // eslint-disable-line laststream/no-html-sink -- textes serveur échappés par esc, gabarits fixes
    '<article class="svc-page soc-page fl-page" aria-labelledby="svc-title"><header class="svc-head svc-head-plain"><div class="svc-head-t" id="fl-head"></div>' +
    '<button type="button" class="btn btn-ghost fl-send" data-fl-send-friend>' + tr('Envoyer un titre à {name}', { name: esc(name) }) + '</button></header>' +
    '<div class="soc-body fl-body" id="fl-body"></div></article>';
  paintBody();
  const h1 = q('#svc-title');
  if (h1) h1.focus({ preventScroll: true });
  load(pid);
}

function setView(patch: Partial<FriendLibView>) {
  fl.view = { ...fl.view, ...patch };
  fl.shown = CHUNK;
  paintGrid();
  root.querySelectorAll<HTMLElement>('[data-fl-type]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.flType === fl.view.type)));
  root.querySelectorAll<HTMLElement>('[data-fl-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.flMode === fl.view.mode)));
}

// ---------- Événements ----------
root.addEventListener('click', (e) => {
  const t = e.target instanceof Element ? e.target : null;
  if (!t || state.kind !== 'friend') return;
  const type = t.closest<HTMLElement>('[data-fl-type]');
  if (type) { e.preventDefault(); setView({ type: type.dataset.flType as FriendLibView['type'] }); return; }
  const mode = t.closest<HTMLElement>('[data-fl-mode]');
  if (mode) { e.preventDefault(); setView({ mode: (fl.view.mode === mode.dataset.flMode ? 'all' : mode.dataset.flMode) as FriendLibView['mode'] }); return; }
  if (t.closest('[data-fl-reset]')) {
    e.preventDefault();
    const input = q<HTMLInputElement>('#fl-q');
    if (input) input.value = '';
    setView({ q: '', type: 'all', mode: 'all' });
    return;
  }
  if (t.closest('[data-fl-more]')) {
    e.preventDefault();
    const first = fl.shown;
    fl.shown += CHUNK;
    paintGrid();
    const next = root.querySelectorAll('#fl-grid .fl-tile')[first];
    const target = next && next.querySelector<HTMLElement>('a, button');
    if (target) target.focus({ preventScroll: true });
    return;
  }
  if (t.closest('[data-fl-retry]')) {
    e.preventDefault();
    fl.lib = { status: 'loading', items: [] };
    paintBody();
    const h1 = q('#svc-title');
    if (h1) h1.focus({ preventScroll: true });
    load(fl.pid);
    return;
  }
  if (t.closest('[data-fl-send-friend]')) { e.preventDefault(); openShareDialog({ media: null, to: [fl.pid] }); return; }
  const send = t.closest<HTMLElement>('[data-fr-send]');
  if (send) {
    e.preventDefault();
    const it = state.byKey.get(send.dataset.frSend);
    if (it) openShareDialog({ media: { type: it.type === 'tv' ? 'series' : 'movie', tmdbId: Number(it.id), title: it.name, poster: it.posterPath || undefined }, to: [fl.pid] });
    return;
  }
  const play = t.closest<HTMLElement>('[data-fr-play]');
  if (play) {
    e.preventDefault();
    const req = directPlayRequest(play.dataset.frPlay as string);
    if (req) playDirect(req, play);
    return;
  }
  const save = t.closest<HTMLButtonElement>('[data-fr-save]');
  if (save) {
    e.preventDefault();
    const it = state.byKey.get(save.dataset.frSave);
    if (!it) return;
    userStore.addToLibrary({ id: it.id, type: it.type, title: it.name, poster: it.posterPath || '', year: it.year || '' });
    save.disabled = true;
    save.textContent = tr('Dans ma bibliothèque');
    toast(tr('Ajouté à ta bibliothèque'));
    const tile = save.closest('.fl-tile');
    const media = tile && tile.querySelector('.fl-media');
    if (media) {
      media.querySelectorAll('.fl-badge').forEach((b) => b.remove());
      media.insertAdjacentHTML('beforeend', '<span class="fl-badge is-common">' + tr('En commun') + '</span>'); // eslint-disable-line laststream/no-html-sink -- textes serveur échappés par esc, gabarits fixes
    }
    const commonPill = q('[data-fl-mode="common"]');
    if (commonPill) commonPill.textContent = tr('En commun avec moi · {common}', { common: countsOf(fl.lib.items, ctx()).common });
    const sub = q('#fl-sub');
    if (sub && fl.lib.status === 'ok') {
      const n = usable(fl.lib.items).length;
      const common = countsOf(fl.lib.items, ctx()).common;
      sub.textContent = tr('{n} titre', { n }) + (n > 1 ? 's' : '') + (common ? ' ' + tr('· {common} déjà dans ta bibliothèque', { common }) : '');
      sub.hidden = false;
    }
  }
});

root.addEventListener('input', (e) => {
  const t = e.target instanceof Element ? (e.target as HTMLInputElement) : null;
  if (!t || state.kind !== 'friend' || t.id !== 'fl-q') return;
  setView({ q: t.value });
});

root.addEventListener('change', (e) => {
  const t = e.target instanceof Element ? (e.target as HTMLSelectElement) : null;
  if (!t || state.kind !== 'friend' || t.id !== 'fl-sort') return;
  setView({ sort: t.value as FriendLibView['sort'] });
});
