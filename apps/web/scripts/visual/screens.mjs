export const VIEWPORTS = {
  desktop: { viewport: { width: 1280, height: 800 } },
  mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  tablet: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true },
  landscape: { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true },
  tv: {
    viewport: { width: 1280, height: 720 },
    userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 WebAppManager',
  },
};

export const A11Y_AS = { tablet: 'mobile', landscape: 'mobile' };

const ALL = ['desktop', 'mobile', 'tv'];
const EVERY = Object.keys(VIEWPORTS);
const SETTINGS = ['playback', 'audio', 'appearance', 'home', 'family', 'sources', 'device', 'account'];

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
  { id: 'masques', hash: '#/hidden', route: 'hidden', ready: '#hid-grid .hid-tile', storage: { 'laststream.homeFilters.demo-alex': HIDDEN_SEED } },
  { id: 'masques-vide', hash: '#/hidden', route: 'hidden', ready: '#hid-grid .hid-empty', viewports: ['desktop'] },
  { id: 'fonctions', hash: '#/fonctions', route: 'features', ready: '#detail .feat-card', viewports: ['desktop', 'mobile'] },
  ...[
    ['collections', '#/collections', 'collections'], ['statistiques', '#/stats', 'stats'],
    ['gout', '#/gout', 'taste'], ['mots', '#/mots', 'words'], ['retrospective', '#/retro', 'retro'],
    ['emissions', '#/emissions', 'shows'], ['ensemble', '#/ensemble', 'ensemble'],
  ].map(([id, hash, route]) => ({ id, hash, route, ready: '#detail h1', viewports: ['desktop'] })),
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

export function expectedShots() {
  return SCREENS.flatMap((s) => (s.viewports ?? ALL).map((v) => ({ screen: s, viewport: v, file: `${v}/${s.id}.png` })));
}
