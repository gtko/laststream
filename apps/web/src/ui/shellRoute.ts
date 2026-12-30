export const DESK_RAIL = '(min-width: 1024px) and (pointer: fine)';

const NAV: [string, string][] = [
  ['#/series', 'series'], ['#/films', 'films'], ['#/scenes', 'scenes'], ['#/documentaires', 'documentaires'],
  ['#/tele', 'tv'], ['#/tv-live', 'tv'], ['#/emissions', 'tv'], ['#/streaming', 'streaming'], ['#/chaines', 'streaming'],
  ['#/ensemble', 'ensemble'], ['#/friends', 'friends'], ['#/forum', 'forum'],
];

const TABS: [string, string][] = [
  ['#/search', 'search'], ['#/ensemble', 'ensemble'], ['#/friends', 'ensemble'], ['#/library', 'library'], ['#/hidden', 'library'],
  ['#/downloads', 'downloads'], ['#/stats', 'stats'], ['#/gout', 'stats'], ['#/mots', 'stats'], ['#/retro', 'stats'], ['#/settings', 'settings'],
];

const ROOTS = new Set([
  '#/search', '#/series', '#/films', '#/documentaires', '#/scenes', '#/tele', '#/tele/soir', '#/tele/chaines', '#/tv-live', '#/emissions',
  '#/streaming', '#/streaming/live', '#/streaming/videos', '#/streaming/plus-tard', '#/chaines', '#/ensemble', '#/friends', '#/forum',
  '#/library', '#/downloads', '#/calendar', '#/choisir', '#/discover', '#/collections', '#/stats', '#/fonctions', '#/settings',
]);

const IMMERSIVE = /^#\/(?:(?:movie|tv|emission|party|list|t|foyer|video|live|telecommande)\/|admin\b|appareil\b|social\/|choisir\/(?:swipe|duel|ensemble)|addon\/)/;

const under = (hash: string, prefix: string) => hash === prefix || hash.startsWith(prefix + '/') || hash.startsWith(prefix + '?');
const lookup = (table: [string, string][], hash: string) => table.find(([p]) => under(hash, p))?.[1] ?? '';

export const isHomeHash = (hash: string): boolean => hash === '' || hash === '#' || hash === '#/';
export const isImmersive = (hash: string): boolean => IMMERSIVE.test(hash);
export const navOf = (hash: string): string => lookup(NAV, hash);
export const tabOf = (hash: string): string => (isHomeHash(hash) ? 'home' : lookup(TABS, hash));
export const needsBack = (hash: string): boolean => !isHomeHash(hash) && !ROOTS.has(hash);
