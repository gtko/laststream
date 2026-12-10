/* Page « Découvrir » (#/discover) : les sélections du catalogue (Nouveaux films, Films tendances, Pour vous…) puis des
 * filtres libres (type, genre, décennie, pays d'origine, note minimale, service) qui construisent une requête discover. */
import { discoverFolders, loadCatalog } from '../data/collections/catalog';
import { buildDiscoverFolder } from '../data/collections/engine';
import { folderTile, pillsHTML, SORTS, startFolderGrid } from './collections.js';
import { detailEl } from './dom.js';
import { teardownFiche } from './fiche.js';
import { svcError, topBar } from './fragments.js';
import { loadServices } from './services';
import { state } from './state.js';
import { esc } from './util';
import { t as tr } from '../i18n';
import type { DiscoverSel } from '../data/collections/engine';
import type { StreamingService } from './services';

/** Choix de l'interface (valeurs des listes). */
type Sel = { media: string; genre: string; decade: string; country: string; rating: string; provider: string; sort: string };
type Option = [value: string | number, label: string];
const root = detailEl as HTMLElement;

/** [libellé, id film, id série] (null : le genre n'existe pas pour ce type). */
const DISCOVER_GENRES: Array<[string, number, number | null]> = [
  [tr('Action'), 28, 10759], [tr('Aventure'), 12, 10759], [tr('Animation'), 16, 16], [tr('Comédie'), 35, 35], [tr('Crime'), 80, 80],
  [tr('Documentaire'), 99, 99], [tr('Drame'), 18, 18], [tr('Famille'), 10751, 10751], [tr('Fantastique'), 14, 10765], [tr('Guerre'), 10752, 10768],
  [tr('Histoire'), 36, null], [tr('Horreur'), 27, null], [tr('Musique'), 10402, null], [tr('Mystère'), 9648, 9648], [tr('Romance'), 10749, null],
  [tr('Science-fiction'), 878, 10765], [tr('Thriller'), 53, null], [tr('Western'), 37, 37],
];
const DISCOVER_DECADES: Option[] = [['', tr('Toutes')], ['2020', tr('2020 à aujourd’hui')], ['2010', tr('Années 2010')], ['2000', tr('Années 2000')], ['1990', tr('Années 1990')],
  ['1980', tr('Années 1980')], ['1970', tr('Années 1970')], ['before', tr('Avant 1970')]];
const DISCOVER_COUNTRIES: Option[] = [['', tr('Tous')], ['FR', tr('France')], ['US', tr('États-Unis')], ['GB', tr('Royaume-Uni')], ['CA', tr('Canada')], ['DE', tr('Allemagne')],
  ['ES', tr('Espagne')], ['IT', tr('Italie')], ['JP', tr('Japon')], ['KR', tr('Corée du Sud')], ['CN', tr('Chine')], ['IN', tr('Inde')], ['SE', tr('Suède')], ['MX', tr('Mexique')], ['BR', tr('Brésil')]];
const DISCOVER_RATINGS: Option[] = [['', tr('Toutes')], ['6', tr('6 et plus')], ['7', tr('7 et plus')], ['8', tr('8 et plus')]];

const select = (id: string, label: string, options: Option[], value: string) =>
  '<label class="dc-field" for="' + id + '"><span>' + esc(label) + '</span><select id="' + id + '" data-dc="' + id + '">' +
  options.map(([v, l]) => '<option value="' + esc(v) + '"' + (String(v) === String(value) ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select></label>';

/** Sélection de l'interface -> paramètres du moteur (pur, testable). */
function selectionToQuery(sel: Sel): DiscoverSel {
  const genre = DISCOVER_GENRES.find(([, m, t]) => String(sel.media === 'tv' ? t : m) === String(sel.genre));
  return {
    media: sel.media === 'tv' ? 'tv' : 'movie',
    genre: genre ? ((sel.media === 'tv' ? genre[2] : genre[1]) as number) : undefined,
    decade: sel.decade || undefined,
    country: sel.country || undefined,
    minRating: sel.rating ? Number(sel.rating) : undefined,
    providers: sel.provider || undefined,
  };
}

export async function showDiscover() {
  teardownFiche();
  const token = state.token;
  state.kind = 'discover';
  document.title = tr('Découvrir · Laststream');
  root.innerHTML = topBar(false) + '<article class="svc-page ct-page is-loading" aria-busy="true" tabindex="-1"><header class="svc-head svc-head-plain"><span class="sk sk-title"></span></header></article>'; // eslint-disable-line laststream/no-html-sink -- gabarits fixes, textes dynamiques échappés par esc
  let cat;
  try { cat = await loadCatalog(); } catch (_) {
    if (token === state.token) root.innerHTML = svcError(tr('Les collections n’ont pas pu être chargées.')); // eslint-disable-line laststream/no-html-sink -- gabarits fixes, textes dynamiques échappés par esc
    return;
  }
  const services = await loadServices().catch(() => []);
  if (token !== state.token) return;
  root.innerHTML = topBar(false) + // eslint-disable-line laststream/no-html-sink -- gabarits fixes, textes dynamiques échappés par esc
    '<article class="svc-page ct-page" aria-labelledby="svc-title"><header class="svc-head svc-head-plain"><div class="svc-head-t">' +
    '<p class="svc-eyebrow">' + tr('Sélections et filtres') + '</p><h1 class="svc-title" id="svc-title" tabindex="-1">' + tr('Découvrir') + '</h1>' +
    '<div class="f-actions" data-nav><a href="#/choisir" data-go class="btn btn-primary btn-sm">' + tr('Pas d’idée ? Choisir pour moi') + '</a></div></div></header>' +
    '<section class="ct-sec" aria-labelledby="dc-sel"><h2 class="row-title" id="dc-sel">' + tr('Sélections') + '</h2>' +
    '<div class="ct-grid" data-nav>' + discoverFolders(cat).map((f) => folderTile(f)).join('') + '</div></section>' +
    '<div id="dc-free-slot"></div></article>';
  const h1 = root.querySelector<HTMLElement>('#svc-title');
  if (h1) h1.focus({ preventScroll: true });
  mountFreeExplore(root.querySelector('#dc-free-slot') as HTMLElement, services);
}

/**
 * Section « Explorer à ta façon » (type, genre, décennie, pays, note, service, tri) et sa grille de résultats, posée dans
 * `slot` : page Découvrir. `services` : services de streaming (loadServices).
 */
function mountFreeExplore(slot: HTMLElement, services: StreamingService[]) {
  const sel: Sel = { media: 'movie', genre: '', decade: '', country: '', rating: '', provider: '', sort: 'popularity' };
  slot.innerHTML = '<section class="ct-sec" aria-labelledby="dc-free"><h2 class="row-title" id="dc-free">' + tr('Explorer à ta façon') + '</h2>' +
    '<div class="dc-form" id="dc-form"></div><p class="cf-count" id="dc-count" role="status" aria-live="polite"></p>' +
    '<div class="lib-grid dc-grid" id="dc-grid" data-nav></div></section>';
  const form = slot.querySelector('#dc-form') as HTMLElement;
  const grid = slot.querySelector('#dc-grid') as HTMLElement;
  const count = slot.querySelector('#dc-count') as HTMLElement;
  const paint = () => {
    const genres = ([['', tr('Tous')]] as Option[]).concat(DISCOVER_GENRES.filter(([, m, t]) => (sel.media === 'tv' ? t : m) != null).map(([l, m, t]): Option => [String(sel.media === 'tv' ? t : m), l]));
    // Deux libellés peuvent partager un identifiant série (Action / Aventure) : on n'en garde qu'un.
    const seen = new Set<string | number>();
    const uniq = genres.filter(([v]) => (seen.has(v) ? false : (seen.add(v), true)));
    form.innerHTML = pillsHTML('dcmedia', [['movie', tr('Films')], ['tv', tr('Séries')]], sel.media, tr('Type de titre')) + // eslint-disable-line laststream/no-html-sink -- gabarits fixes, textes dynamiques échappés par esc
      '<div class="dc-fields">' +
      select('dc-genre', tr('Genre'), uniq, sel.genre) + select('dc-decade', tr('Décennie'), DISCOVER_DECADES, sel.decade) +
      select('dc-country', tr('Pays d’origine'), DISCOVER_COUNTRIES, sel.country) + select('dc-rating', tr('Note minimale'), DISCOVER_RATINGS, sel.rating) +
      select('dc-provider', tr('Service de streaming'), ([['', tr('Tous')]] as Option[]).concat(services.map((s): Option => [s.ids.join('|'), s.name])), sel.provider) +
      select('dc-sort', tr('Trier par'), SORTS.slice(1) as Option[], sel.sort) + '</div>';
  };
  const run = () => {
    count.textContent = '';
    const folder = buildDiscoverFolder(selectionToQuery(sel));
    startFolderGrid({
      host: grid, folder, sort: sel.sort, media: 'all',
      onCount: (n: number, done: boolean) => { count.textContent = done ? n + (n > 1 ? ' titres' : ' titre') : tr('{n} titres et plus', { n }); },
    });
  };
  form.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-dcmedia]') : null;
    if (!b) return;
    e.preventDefault();
    sel.media = b.dataset.dcmedia as string;
    sel.genre = '';
    paint();
    const again = form.querySelector<HTMLElement>('[data-dcmedia="' + sel.media + '"]');
    if (again) again.focus({ preventScroll: true });
    run();
  });
  form.addEventListener('change', (e) => {
    const s = e.target instanceof Element ? e.target.closest<HTMLSelectElement>('[data-dc]') : null;
    if (!s) return;
    sel[(s.dataset.dc as string).replace('dc-', '') as keyof Sel] = s.value;
    run();
  });
  paint();
  run();
}
