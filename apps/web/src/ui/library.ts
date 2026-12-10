/* Listes du profil, côté démarrage : « Ma bibliothèque » (la collection, « Mes favoris » d'un profil enfant) et
 * « À regarder plus tard » (liste à part, synchronisée avec la watchlist Trakt et le « Plan to Watch » Simkl, LAST-1696).
 * Ici : bascules, libellés des boutons et rangées de l'accueil. La page #/library est chargée à la demande (libraryPage.js). */
import { isKidProfile } from '../data/auth';
import { userStore, type LibraryEntry } from '../data/userStore';
import { register, toItem } from './catalog';
import { toast } from './dom.js';
import { applyOrder, getOrder, type OrderedList } from '../data/listOrder';
import { ICON } from './icons';
import { row } from './fragments';
import { keepRowState } from './rows';
import { state } from './state.js';
import { fillMissingPosters } from './posters';
import { posterCard } from './tiles';
import { t as tr } from '../i18n';
import { unlockFeature } from '../data/features';

/** Titre affiché (tuile, fiche) tel que les listes le lisent. */
interface ListTitle { id: number | string; type: string; name: string; posterPath?: string; year?: string }
interface ToggleLabels { tip: string; label: string; icon: string }

const entryOf = (it: ListTitle): Omit<LibraryEntry, 'addedAt'> => {
  const known = state.byKey.get(it.type + ':' + it.id);
  return { id: Number(it.id), type: it.type as LibraryEntry['type'], title: it.name, poster: it.posterPath || '', year: (known && known.year) || it.year || '' };
};

// ---- Bibliothèque ----
export const inLib = (key: string): boolean => userStore.inLibrary(key);
export const toggleLib = (it: ListTitle): boolean => userStore.toggleLibrary(entryOf(it));

/** Libellés du bouton bibliothèque (aperçu au survol, menus). */
export const libButton = (on: boolean): ToggleLabels => ({
  tip: on ? tr('Dans ta bibliothèque') : tr('Ajouter à ma bibliothèque Laststream'),
  label: on ? tr('Retirer de ma bibliothèque') : tr('Ajouter à ma bibliothèque'),
  icon: on ? ICON.check : ICON.list,
});

/** Bascule bibliothèque avec message ; renvoie l'état final. */
export function toggleLibToast(it: ListTitle): boolean {
  const on = toggleLib(it);
  toast(on ? tr('Ajouté à ta bibliothèque') : tr('Retiré de ta bibliothèque'));
  renderLibrary();
  return on;
}

// ---- À regarder plus tard ----
export const inLater = (key: string): boolean => userStore.inLater(key);

/** Libellés du bouton « À regarder plus tard » (fiche, aperçu au survol, menus). */
export const laterButton = (on: boolean): ToggleLabels => ({
  tip: on ? tr('Dans « À regarder plus tard »') : tr('Regarder plus tard'),
  label: on ? tr('Retirer de « À regarder plus tard »') : tr('Ajouter à « À regarder plus tard »'),
  icon: on ? ICON.check : ICON.clock,
});

/** Bouton rond de la fiche (`data-later`, géré par events.js). */
export function laterButtonHTML(key: string, cls = 'btn-round'): string {
  const on = inLater(key);
  const b = laterButton(on);
  return '<button type="button" class="' + cls + (on ? ' is-on' : '') + '" data-later="' + key + '" aria-pressed="' + on + '" data-tip="' + b.tip + '" aria-label="' + b.label + '">' + b.icon + '</button>';
}

/** Met un bouton de bascule à jour après un changement (`labels` : libButton ou laterButton). */
export function paintToggle(btn: Element, on: boolean, labels: (on: boolean) => ToggleLabels): void {
  const b = labels(on);
  btn.setAttribute('aria-pressed', String(on));
  btn.classList.toggle('is-on', on);
  // eslint-disable-next-line laststream/no-html-sink -- icône SVG constante (icons.ts)
  btn.innerHTML = b.icon;
  (btn as HTMLElement).dataset.tip = b.tip;
  btn.setAttribute('aria-label', b.label);
}

/** Bascule « À regarder plus tard » avec message ; renvoie l'état final et met à jour les boutons affichés du titre. */
export function toggleLaterToast(it: ListTitle): boolean {
  const key = it.type + ':' + it.id;
  const on = userStore.toggleLater(entryOf(it));
  if (on) unlockFeature('plus-tard');
  toast(on ? tr('Ajouté à « À regarder plus tard »') : tr('Retiré de « À regarder plus tard »'));
  document.querySelectorAll('[data-later="' + key + '"]').forEach((b) => paintToggle(b, on, laterButton));
  renderLater();
  return on;
}

// ---- Rangées de l'accueil ----
/**
 * Derniers ajouts d'abord, ou l'ordre choisi à la main dans « Ma liste » (data/listOrder).
 */
export function inChosenOrder<T extends { key: string; added: number }>(items: T[], list: OrderedList): T[] {
  const sorted = items.sort((a, b) => b.added - a.added);
  const order = getOrder(list);
  return order ? applyOrder(sorted, order) : sorted;
}

const itemsOf = (list: LibraryEntry[]) => list.map((x) => {
  const raw: Record<string, unknown> = { id: x.id, poster_path: x.poster };
  raw[x.type === 'tv' ? 'name' : 'title'] = x.title;
  const it: ListTitle & { key: string; added: number } = register(toItem(raw, x.type));
  it.added = x.addedAt || 0;
  return it;
});
export const libItems = () => itemsOf(userStore.getLibrary());
export const laterItems = () => itemsOf(userStore.getLater());

/** Dernier HTML de la rangée par emplacement : un rafraîchissement sans changement ne redessine rien. */
const rowHtml = new WeakMap<HTMLElement, string>();

type ListItem = ReturnType<typeof libItems>[number];

function paintRow(slotId: string, id: string, title: string, items: ListItem[], cardOpts: (it: ListItem) => { watched: boolean } | undefined) {
  const slot = document.getElementById(slotId);
  if (!slot) return;
  if (!items.length) { slot.innerHTML = ''; rowHtml.delete(slot); return; }
  const top = items.slice(0, 30);
  const html = '<section class="row-section" id="' + id + '" aria-labelledby="h-' + id + '"><h2 class="row-title" id="h-' + id + '">' + title + ' ' +
    '<a class="row-link" href="#/library" data-libnav="' + id + '">' + tr('Tout voir') + '</a></h2>' + row(top.map((it) => posterCard(it, cardOpts(it))).join('')) + '</section>';
  if (rowHtml.get(slot) === html) return;
  rowHtml.set(slot, html);
  // eslint-disable-next-line laststream/no-html-sink -- rangée construite par posterCard, qui échappe titres et affiches
  keepRowState(slot, () => { slot.innerHTML = html; }, 'data-tile');
  fillMissingPosters(top);
}

export function renderLibrary() {
  paintRow('lib-slot', 'bibliotheque', isKidProfile() ? tr('Mes favoris') : tr('Ma bibliothèque'), inChosenOrder(libItems(), 'library'), () => undefined);
}

/** « À regarder plus tard », juste sous « Reprendre » : derniers ajouts d'abord, films déjà vus en fin de rangée. */
export function renderLater() {
  const seen = (it: ListItem) => (it.type === 'movie' && userStore.isWatched(it.key) ? 1 : 0);
  const ordered = inChosenOrder(laterItems(), 'later');
  const rank = new Map(ordered.map((it, i) => [it, i]));
  const at = (it: ListItem) => rank.get(it) ?? 0;
  paintRow('later-slot', 'plus-tard', tr('À regarder plus tard'), ordered.sort((a, b) => seen(a) - seen(b) || at(a) - at(b)), (it) => (seen(it) ? { watched: true } : undefined));
}

// Page #/library chargée à la demande.
const page = () => import('./libraryPage');
export const renderLibraryPage = (restore?: boolean) => page().then((m) => m.renderLibraryPage(restore));
export const setLibMode = (mode: string) => page().then((m) => m.setLibMode(mode));
