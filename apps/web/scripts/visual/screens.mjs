// Écrans couverts par les tests visuels (scripts/visual/run.mjs) : pour chacun, l'adresse ouverte en mode démo, la route
// du routeur (src/ui/router.ts, `kind`) qu'il couvre, et les formats où il est capturé. Une capture de référence par
// écran et par format vit dans tests/visual/<format>/<écran>.png (règle cliquet : scripts/arch/visual-coverage.test.mjs).
//
// Données pures (aucun import) : la règle cliquet lit ce fichier sans lancer de navigateur.

/** Formats d'écran. `tv` : agent utilisateur webOS, l'app passe en mode TV (src/ui/device.js). */
export const VIEWPORTS = {
  desktop: { viewport: { width: 1280, height: 800 } },
  mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  /** Tablette tenue droite, au doigt : barre du haut complète et onglets du bas. */
  tablet: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true },
  /** Téléphone couché : l'image, le titre et les boutons tiennent dans 390 px de haut. */
  landscape: { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true },
  tv: {
    viewport: { width: 1280, height: 720 },
    userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 WebAppManager',
  },
};

/** Formats qui affichent le même contenu que le téléphone : les défauts d'accessibilité déjà gelés pour lui y sont les
 * mêmes (balisage identique), ils partagent donc ses exceptions. Mise en page et focus restent contrôlés sans exception. */
export const A11Y_AS = { tablet: 'mobile', landscape: 'mobile' };

const ALL = ['desktop', 'mobile', 'tv'];
const EVERY = Object.keys(VIEWPORTS);
const SETTINGS = ['playback', 'audio', 'appearance', 'home', 'family', 'sources', 'device', 'account'];

/**
 * @typedef {object} Screen
 * @property {string} id nom du fichier de référence
 * @property {string} hash adresse ouverte (après `?demo=1&clean=1`)
 * @property {string} route `kind` du routeur couvert (`home` : accueil, hors routeur)
 * @property {string} ready sélecteur attendu avant la capture
 * @property {string[]} [viewports] formats (tous par défaut)
 * @property {string} [profile] profil de démo (alex par défaut)
 * @property {string} [shot] sélecteur de l'élément capturé (sinon la fenêtre)
 * @property {Record<string, string>} [storage] entrées localStorage posées avant le chargement
 * @property {Array<{click?: string, optional?: boolean, expandAll?: string, hash?: string, wait?: string, key?: string}>} [steps]
 *   actions avant la capture
 */

/** Filtres d'accueil du profil de démo avec des titres masqués (catalogue factice, apps/site/guides-capture/mock-catalog.mjs). */
const HIDDEN_SEED = JSON.stringify({
  genres: [], completed: [],
  hidden: [
    ['movie', 1019, "La Maison des brumes", 'horreur'],
    ['tv', 2002, "Station Orion", 'scifi'],
    ['movie', 1020, "Le Silence du marché", 'noir'],
    ['tv', 2004, "Les Ombres de Brume", 'horreur'],
    ['movie', 1015, "Pépite et le dragon", 'fantasy'],
    ['tv', 2006, "Le Ranch des Sept Vents", 'western'],
    ['movie', 1013, "Le Bâtisseur d’étoiles", 'anime'],
    ['tv', 2005, "Ruelles de Lyon", 'noir'],
    ['movie', 1010, "Kiko et le dragon de papier", 'anime'],
    ['tv', 2001, "La Côte des Murmures", 'ocean'],
    ['movie', 1014, "Lou et la baleine bleue", 'ocean'],
    ['movie', 1099, "Un titre sans affiche", ''],
  ].map(([type, id, title, theme], n) => ({ key: `${type}:${id}`, title, poster: theme ? `/${theme}-${id}.jpg` : '', addedAt: 1765400000000 - n * 3600000 })),
});

/** @type {Screen[]} */
export const SCREENS = [
  { id: 'accueil', hash: '#/', route: 'home', ready: '.row-title', viewports: EVERY },
  { id: 'accueil-enfant', hash: '#/', route: 'home', profile: 'leo', ready: '.row-title', viewports: ['desktop'] },
  { id: 'fiche-film', hash: '#/movie/1001', route: 'fiche', ready: '#detail h1', viewports: EVERY },
  { id: 'fiche-serie', hash: '#/tv/2001', route: 'fiche', ready: '#detail h1' },
  { id: 'films', hash: '#/films', route: 'hub', ready: '#detail .row-title', viewports: [...ALL, 'tablet'] },
  { id: 'series', hash: '#/series', route: 'hub', ready: '#detail .row-title' },
  { id: 'documentaires', hash: '#/documentaires', route: 'hub', ready: '#detail h1' },
  { id: 'tv', hash: '#/tele', route: 'tele', ready: '#detail h1', viewports: [...ALL, 'tablet'] },
  { id: 'tv-guide', hash: '#/tv-live', route: 'tvlive', ready: '#detail h1', viewports: ['desktop'] },
  // Streaming dépend d'un interrupteur lu après le démarrage : l'adresse est ouverte une fois l'accueil affiché.
  { id: 'streaming', hash: '#/', route: 'ch', ready: '.row-title', steps: [{ hash: '#/streaming', wait: '#detail h1' }] },
  { id: 'ma-liste', hash: '#/library', route: 'library', ready: '#detail h1', viewports: EVERY },
  { id: 'accueil-modifier', hash: '#/accueil/modifier', route: 'homeedit', ready: '#detail h1' },
  { id: 'recherche', hash: '#/search', route: 'search', ready: '#detail input', viewports: [...ALL, 'tablet'] },
  { id: 'explorer', hash: '#/discover', route: 'discover', ready: '#detail h1' },
  { id: 'calendrier', hash: '#/calendar', route: 'calendar', ready: '#detail h1', viewports: ['desktop', 'mobile'] },
  { id: 'choisir', hash: '#/choisir', route: 'pick', ready: '#detail h1', viewports: ['desktop', 'mobile'] },
  { id: 'scenes-cultes', hash: '#/scenes', route: 'scenes', ready: '#detail h1', viewports: ['desktop', 'mobile'] },
  { id: 'connecter-appareil', hash: '#/appareil', route: 'device', ready: '#detail h1', viewports: ['desktop', 'mobile'] },
  { id: 'telechargements', hash: '#/downloads', route: 'downloads', ready: '#detail h1', viewports: ['desktop'] },
  // Titres masqués : 12 titres du catalogue factice posés dans les filtres d'accueil du profil, l'un sans affiche.
  { id: 'masques', hash: '#/hidden', route: 'hidden', ready: '#hid-grid .hid-tile', storage: { 'laststream.homeFilters.demo-alex': HIDDEN_SEED } },
  { id: 'masques-vide', hash: '#/hidden', route: 'hidden', ready: '#hid-grid .hid-empty', viewports: ['desktop'] },
  { id: 'fonctions', hash: '#/fonctions', route: 'features', ready: '#detail .feat-card', viewports: ['desktop', 'mobile'] },
  // Autres pages, au format bureau seulement (temps de CI) : la mise en page commune est déjà couverte sur mobile et TV.
  ...[
    ['collections', '#/collections', 'collections'], ['statistiques', '#/stats', 'stats'],
    ['gout', '#/gout', 'taste'], ['mots', '#/mots', 'words'], ['retrospective', '#/retro', 'retro'],
    ['emissions', '#/emissions', 'shows'], ['ensemble', '#/ensemble', 'ensemble'],
  ].map(([id, hash, route]) => ({ id, hash, route, ready: '#detail h1', viewports: ['desktop'] })),
  // Réglages : le menu (sur téléphone, il occupe l'écran), puis chaque catégorie avec « Plus de réglages » déplié.
  { id: 'reglages', hash: '#/settings', route: 'settings', ready: '.set-nav-list' },
  ...SETTINGS.map((cat) => ({
    id: `reglages-${cat}`, hash: `#/settings/${cat}`, route: 'settings', ready: `#set-p-${cat}`, shot: `#set-p-${cat}`,
    steps: [{ expandAll: `#set-p-${cat}` }],
  })),
  {
    id: 'reglages-ambiance-editeur', hash: '#/settings/appearance', route: 'settings', ready: '#set-p-appearance', shot: '#set-p-appearance',
    viewports: ['desktop'],
    steps: [{ click: '#set-p-appearance button:has-text("Créer une ambiance")' }],
  },
];

/** Paires (écran, format) attendues : une référence chacune. */
export function expectedShots() {
  return SCREENS.flatMap((s) => (s.viewports ?? ALL).map((v) => ({ screen: s, viewport: v, file: `${v}/${s.id}.png` })));
}
