/* Pagination par section de la page Recherche (ODY-215) : nombre de résultats affichés au départ et taille d'un lot « Charger plus ».
 * Vue « Tout » : 18 par section (trois rangées de six sur grand écran) ; dans un filtre unique, 36. Personnalités : 12, puis 24. */
import { t } from '../i18n';
const BASE_ALL = 18;
const BASE_ONE = 36;
const PEOPLE_ALL = 12;
const PEOPLE_ONE = 24;
/** Pages TMDB demandées au plus par clic : évite une rafale de requêtes quand presque rien ne passe les filtres. */
export const MAX_PAGES_PER_CLICK = 3;

/** Taille d'un lot (et du départ) pour une section, selon le filtre actif. */
export function batchSize(kind: string, filter: string) {
  const single = filter !== 'all';
  return kind === 'people' ? (single ? PEOPLE_ONE : PEOPLE_ALL) : (single ? BASE_ONE : BASE_ALL);
}

/** Nombre de résultats affichables dans une section après `lots` clics sur « Charger plus ». */
export function sectionLimit(kind: string, filter: string, lots: unknown) {
  return batchSize(kind, filter) * (1 + Math.max(0, Number(lots) || 0));
}

/** Le clic doit-il aller chercher d'autres pages ? Oui s'il manque des résultats pour remplir le lot et que la liste n'est pas finie. */
export function needsMore(loaded: number, limit: number, done: boolean) {
  return !done && loaded < limit;
}

/** Résultats chargés mais encore masqués dans une section (jamais négatif). */
export function hiddenCount(loaded: number, limit: number) {
  return Math.max(0, loaded - limit);
}

/** Libellé du bouton : ce qu'il reste ; « + » tant que d'autres pages peuvent encore arriver. */
export function moreLabel(loaded: number, limit: number, done: boolean) {
  const rest = hiddenCount(loaded, limit);
  if (!rest && done) return '';
  return rest ? t('Charger plus ({rest}{v} restant{v2})', { rest, v: (done ? '' : '+'), v2: (rest > 1 ? 's' : '') }) : t('Charger plus');
}

/** Un bouton est-il utile ? Oui s'il reste des résultats masqués ou d'autres pages à venir. */
export const hasMore = (loaded: number, limit: number, done: boolean) => hiddenCount(loaded, limit) > 0 || !done;

