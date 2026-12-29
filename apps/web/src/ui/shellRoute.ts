/* Ossature commune de l'application (barre du haut, onglets du bas) : ce que chaque adresse affiche. Fonctions pures, testées.
 * Trois familles de pages :
 *  - destination : atteinte par un menu (Films, TV, Ma liste, Réglages…) : barre du haut complète, onglets ;
 *  - sous-page : ouverte depuis une autre (collection, service, personne…) : même barre, avec Retour en tête, onglets ;
 *  - plein cadre : une fiche, une émission, un duel, un salon : l'image prend l'écran, boutons ronds Retour et Accueil. */

/** Ordinateur : le menu est un rail à gauche, comme sur TV (ui/tvRail.ts). Une tablette couchée, au doigt, garde la barre du haut. */
export const DESK_RAIL = '(min-width: 1024px) and (pointer: fine)';

/** Entrée du menu principal (topnav) de chaque adresse, la première qui correspond gagne. */
const NAV: [string, string][] = [
  ['#/series', 'series'], ['#/films', 'films'], ['#/scenes', 'scenes'], ['#/documentaires', 'documentaires'],
  ['#/tele', 'tv'], ['#/tv-live', 'tv'], ['#/emissions', 'tv'], ['#/streaming', 'streaming'], ['#/chaines', 'streaming'],
  ['#/ensemble', 'ensemble'], ['#/friends', 'friends'], ['#/forum', 'forum'],
];

/** Onglet du bas de chaque adresse (identifiants de tabbar(), ui/home.ts). */
const TABS: [string, string][] = [
  ['#/search', 'search'], ['#/ensemble', 'ensemble'], ['#/friends', 'ensemble'], ['#/library', 'library'], ['#/hidden', 'library'],
  ['#/downloads', 'downloads'], ['#/stats', 'stats'], ['#/gout', 'stats'], ['#/mots', 'stats'], ['#/retro', 'stats'], ['#/settings', 'settings'],
];

/** Destinations d'un menu : pas de bouton Retour (le logo, le menu et les onglets suffisent). */
const ROOTS = new Set([
  '#/search', '#/series', '#/films', '#/documentaires', '#/scenes', '#/tele', '#/tele/soir', '#/tele/chaines', '#/tv-live', '#/emissions',
  '#/streaming', '#/streaming/live', '#/streaming/videos', '#/streaming/plus-tard', '#/chaines', '#/ensemble', '#/friends', '#/forum',
  '#/library', '#/downloads', '#/calendar', '#/choisir', '#/discover', '#/collections', '#/stats', '#/fonctions', '#/settings',
]);

/** Pages plein cadre ou hors de l'application (invitation, administration) : ni barre commune ni onglets. */
const IMMERSIVE = /^#\/(?:(?:movie|tv|emission|party|list|t|foyer|video|live|telecommande)\/|admin\b|appareil\b|social\/|choisir\/(?:swipe|duel|ensemble)|addon\/)/;

const under = (hash: string, prefix: string) => hash === prefix || hash.startsWith(prefix + '/') || hash.startsWith(prefix + '?');
const lookup = (table: [string, string][], hash: string) => table.find(([p]) => under(hash, p))?.[1] ?? '';

export const isHomeHash = (hash: string): boolean => hash === '' || hash === '#' || hash === '#/';
export const isImmersive = (hash: string): boolean => IMMERSIVE.test(hash);
export const navOf = (hash: string): string => lookup(NAV, hash);
export const tabOf = (hash: string): string => (isHomeHash(hash) ? 'home' : lookup(TABS, hash));
/** Faut-il un bouton Retour dans la barre du haut ? */
export const needsBack = (hash: string): boolean => !isHomeHash(hash) && !ROOTS.has(hash);
