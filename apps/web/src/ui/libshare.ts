/* Bibliothèque partagée : visibilité (privée / amis) de chaque titre, et de toute la bibliothèque d'un coup.
 * Privée par défaut ; seuls les titres « amis » apparaissent dans la bibliothèque d'un ami (profils enfants : aucun partage). */
import { isKidProfile, isServerMode } from '../data/auth';
import { setAllVisibility, setItemVisibility } from '../data/socialApi';
import { socialErrorText } from '../data/socialText';
import { getLibrary } from '../data/userApi';
import { userStore } from '../data/userStore';
import { runOnce, TOGGLE_COOLDOWN_MS } from './busy';
import { detailEl, toast } from './dom.js';
import { SET_ICON } from './settings-ui.js';
import { state } from './state.js';
import { esc } from './util.js';
import { t as tr } from '../i18n';

/** Clé de titre (`movie:550`) -> 'private' | 'friends'. Absent : privée. */
type Vis = 'private' | 'friends';
const vis = new Map<string, Vis>();
let loaded = false;

export const sharingAvailable = () => isServerMode() && !isKidProfile();
export const visibilityOf = (key: string): Vis => vis.get(key) || 'private';
const kindOf = (key: string) => (key.startsWith('tv:') ? 'series' : 'movie');
const idOf = (key: string) => key.slice(key.indexOf(':') + 1);

/** Lit la visibilité de chaque titre de la bibliothèque du profil actif. */
export async function loadVisibility() {
  if (!sharingAvailable()) return false;
  try {
    const res = await getLibrary(userStore.currentProfile().id);
    vis.clear();
    for (const i of res.items) {
      if (i.tmdbId != null) vis.set((i.type === 'series' ? 'tv:' : 'movie:') + i.tmdbId, i.visibility === 'friends' ? 'friends' : 'private');
    }
    loaded = true;
  } catch {
    loaded = false;
  }
  return loaded;
}

/** Bouton œil en coin d'une affiche de la page Bibliothèque. */
export function visButtonHTML(key: string) {
  if (!sharingAvailable()) return '';
  const shared = visibilityOf(key) === 'friends';
  return '<button type="button" class="lib-vis' + (shared ? ' is-on' : '') + '" data-libvis="' + esc(key) + '" aria-pressed="' + shared + '" ' +
    'aria-label="' + (shared ? tr('Visible par tes amis (rendre privé)') : tr('Privé (partager avec mes amis)')) + '" title="' + (shared ? tr('Visible par tes amis') : tr('Privé')) + '">' +
    (shared ? SET_ICON.eye : SET_ICON.eyeOff) + '</button>';
}

/** Commandes de partage global, sous les filtres de la page. */
export function shareControlsHTML() {
  if (!sharingAvailable()) return '';
  return '<div class="pills" data-nav role="group" aria-label="' + tr('Partage avec mes amis') + '">' +
    '<button type="button" class="pill" data-libshare="friends">' + tr('Partager avec mes amis') + '</button>' +
    '<button type="button" class="pill" data-libshare="private">' + tr('Tout garder privé') + '</button></div>' +
    '<p class="lib-share-note" data-libshare-note>' + tr('Par défaut, ta bibliothèque est privée. L’œil sur une affiche la rend visible par tes amis.') + '</p>';
}

function paint(key: string) {
  (detailEl as HTMLElement).querySelectorAll<HTMLElement>('[data-libvis]').forEach((b) => {
    if (b.dataset.libvis !== key) return;
    const shared = visibilityOf(key) === 'friends';
    b.classList.toggle('is-on', shared);
    b.setAttribute('aria-pressed', String(shared));
    b.setAttribute('aria-label', shared ? tr('Visible par tes amis (rendre privé)') : tr('Privé (partager avec mes amis)'));
    b.title = shared ? tr('Visible par tes amis') : tr('Privé');
    b.innerHTML = shared ? SET_ICON.eye : SET_ICON.eyeOff; // eslint-disable-line laststream/no-html-sink -- icônes fixes
  });
}

/** Bascule la visibilité d'un titre (optimiste, retour arrière si le serveur refuse). */
export async function toggleVisibility(key: string) {
  const before = visibilityOf(key);
  const next: Vis = before === 'friends' ? 'private' : 'friends';
  vis.set(key, next);
  paint(key);
  try {
    await setItemVisibility(userStore.currentProfile().id, kindOf(key), idOf(key), next);
    toast(next === 'friends' ? tr('Visible par tes amis') : tr('Titre privé'));
    return true;
  } catch (err) {
    vis.set(key, before);
    paint(key);
    toast(socialErrorText(err));
    return false;
  }
}

/** Change la visibilité de toute la bibliothèque (ou des films / séries seulement, selon le filtre de la page). */
export async function setAll(visibility: Vis) {
  const type = state.libView.type === 'movie' ? 'movie' : state.libView.type === 'tv' ? 'series' : undefined;
  const scope = type === 'movie' ? tr('des films') : type === 'series' ? tr('des séries') : tr('de toute la bibliothèque');
  if (visibility === 'friends' && !window.confirm(tr('Rendre visibles par tes amis les titres {scope} ?', { scope }))) return false;
  try {
    const res = await setAllVisibility(userStore.currentProfile().id, visibility, type);
    userStore.getLibrary().forEach((e) => {
      const key = e.type + ':' + e.id;
      if (!type || kindOf(key) === type) { vis.set(key, visibility); paint(key); }
    });
    const note = (detailEl as HTMLElement).querySelector('[data-libshare-note]');
    const text = tr('{updated} titre', { updated: res.updated }) + (res.updated > 1 ? 's' : '') + (visibility === 'friends' ? ' ' + tr('visibles par tes amis.') : ' ' + tr('remis en privé.'));
    if (note) note.textContent = text;
    toast(text);
    return true;
  } catch (err) {
    toast(socialErrorText(err));
    return false;
  }
}

(detailEl as HTMLElement).addEventListener('click', (e) => {
  const t = e.target instanceof Element ? e.target : null;
  if (!t || state.kind !== 'library') return;
  const one = t.closest<HTMLElement>('[data-libvis]');
  if (one) { e.preventDefault(); e.stopPropagation(); runOnce('libvis:' + one.dataset.libvis, () => toggleVisibility(one.dataset.libvis as string), { el: one, cooldown: TOGGLE_COOLDOWN_MS }); return; }
  const all = t.closest<HTMLElement>('[data-libshare]');
  if (all) { e.preventDefault(); runOnce('libshare-all', () => setAll(all.dataset.libshare as Vis), { el: all, cooldown: TOGGLE_COOLDOWN_MS }); }
}, true);

