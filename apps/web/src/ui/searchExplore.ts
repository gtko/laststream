/* Recherche (#/search) qui sert aussi à explorer : ce qui vivait dans les pages Découvrir et Collections du menu.
 * Champ vide : Sélections, toutes les Collections (pastilles de catégories) et « Explorer à ta façon » (filtres libres).
 * Texte tapé : une rangée « Collections » en tête des résultats (« marvel », « ghibli »…). Pas pour un profil enfant. */
import { isKidProfile } from '../data/auth';
import { discoverFolders, loadCatalog, matchingFolders, SERVICES_CATEGORY, type Catalog } from '../data/collections/catalog';
import { t } from '../i18n';
import { folderTile, renderHub } from './collections.js';
import { loadServices } from './services.js';
import { esc } from './util.js';

/** Catalogue déjà chargé (l'accueil le charge pour ses rangées) : la rangée des résultats s'affiche sans attendre. */
let loaded: Catalog | null = null;

const COLS_SLOT = 'srch-cols';

/** Rangée « Collections » des résultats pour `q` (vide sans correspondance). Pur. */
export function colsRowHTML(cat: Catalog, q: string): string {
  const hits = matchingFolders(cat, q);
  if (!hits.length) return '';
  return '<section class="srch-group srch-cols" aria-labelledby="srch-h-cols"><h2 class="row-title" id="srch-h-cols">' + esc(t('Collections')) + '</h2>' +
    '<div class="row ct-row" data-nav>' + hits.map((f) => folderTile(f)).join('') + '</div></section>';
}

/**
 * Emplacement de la rangée « Collections » dans les résultats (vue « Tout » seulement). Catalogue pas encore chargé :
 * l'emplacement est vide et se remplit au chargement, si la même recherche est toujours affichée.
 */
export function colsSlotHTML(q: string, filter: string, root: ParentNode = document): string {
  if (filter !== 'all' || isKidProfile()) return '';
  if (loaded) return '<div id="' + COLS_SLOT + '" data-q="' + esc(q) + '">' + colsRowHTML(loaded, q) + '</div>';
  void loadCatalog().then((cat) => {
    loaded = cat;
    const slot = root.querySelector('#' + COLS_SLOT);
    if (slot instanceof HTMLElement && slot.dataset.q === q) slot.innerHTML = colsRowHTML(cat, q); // eslint-disable-line laststream/no-html-sink -- titres échappés par folderTile
  }, () => undefined);
  return '<div id="' + COLS_SLOT + '" data-q="' + esc(q) + '"></div>';
}

/** Catégorie ouverte d'abord : les services de streaming, sinon la première. */
export const firstCategory = (cat: Catalog): string =>
  cat.categories.some((c) => c.id === SERVICES_CATEGORY) ? SERVICES_CATEGORY : (cat.categories[0]?.id ?? '');

/** HTML des sections du champ vide (pur) : Sélections, Collections, emplacement des filtres libres. */
export function exploreHTML(cat: Catalog): string {
  return '<section class="row-section srch-explore" aria-labelledby="srch-sel-h"><h2 class="row-title" id="srch-sel-h">' + esc(t('Sélections')) + '</h2>' +
    '<div class="row ct-row" data-nav>' + discoverFolders(cat).map((f) => folderTile(f)).join('') + '</div></section>' +
    '<section class="row-section srch-explore" aria-labelledby="srch-col-h"><h2 class="row-title" id="srch-col-h">' + esc(t('Collections')) + '</h2>' +
    '<p class="srch-ai-note">' + esc(t('Studios, sagas, services, réalisateurs et thèmes.')) + '</p><div class="ct-hub" id="srch-hub"></div></section>' +
    '<div class="srch-explore" id="srch-free"></div>';
}

/**
 * Remplit `host` (sous les recherches récentes et les tendances). `live` : faux si la page a changé entre-temps.
 * Les filtres libres viennent du module Découvrir, chargé à la demande.
 */
export async function paintExplore(host: Element | null, live: () => boolean): Promise<void> {
  if (!host || isKidProfile()) return;
  let cat: Catalog;
  try { cat = await loadCatalog(); } catch (_) { return; }
  loaded = cat;
  if (!live() || !host.isConnected) return;
  host.innerHTML = exploreHTML(cat); // eslint-disable-line laststream/no-html-sink -- titres échappés par folderTile/esc
  // Une catégorie à la fois (les services d'abord) : « Toutes » d'un coup ferait plusieurs écrans de tuiles.
  renderHub(host.querySelector('#srch-hub'), cat, firstCategory(cat), false);
  const [services, discover] = await Promise.all([loadServices().catch(() => []), import('./discover.js')]);
  const free = host.querySelector('#srch-free');
  if (live() && free) discover.mountFreeExplore(free, services);
}
