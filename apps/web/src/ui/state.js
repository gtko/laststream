/* Port du prototype (voir tools/port-prototype.mjs). */


export const state = {
  status: 'loading', // loading | ready | error
  data: /** @type {any} */ (null), // données de l'accueil (home.ts loadHome, kids.ts loadKidsHome)
  details: new Map(), // clé -> détail léger (mise en avant)
  byKey: new Map(), // clé -> élément canonique
  ai: /** @type {{ status: string, items: any[], date?: string }} */ ({ status: 'idle', items: [] }),
  dwell: { timer: /** @type {ReturnType<typeof setTimeout> | null} */ (null), el: /** @type {import('./preview').MediaEl | null} */ (null) },
  preview: /** @type {import('./preview').Preview | null} */ (null),
  lastFocus: /** @type {Element | null} */ (null), // élément qui a ouvert la vue détail (focus rendu au retour)
  inDetail: false,
  homeScroll: 0,
  depth: 0, // 1 si la fiche a été ouverte depuis l'accueil (history.back() y revient)
  token: 0, // jeton de rendu de la fiche
  ficheKey: '',
  ficheName: '', // nom du titre affiché (tiroir « Sources »)
  model: /** @type {any} */ (null), // titre de la fiche ouverte (modèle de catalogue), null hors fiche
  searchQ: '', // requête de la page Recherche (search.ts), rendue au retour
  kind: '', // page affichée dans la vue détail (library, fiche, calendar…), vide à l'accueil
  libView: /** @type {{ type: string, sort: string, avail?: boolean }} */ ({ type: 'all', sort: 'date' }),
  libMode: 'later', // onglet de « Ma liste » : « later » (À regarder plus tard), « library » (Ma bibliothèque) ou « watched » (Vus)
  scrolls: new Map(), curHash: '', popping: false, restoreY: null, pp: /** @type {import('./person').PersonPage | null} */ (null),
  top10: new Map(), // clé -> rang dans le Top 10 du jour (serveur) : titres déjà affichés à l'accueil
  topBadge: new Map(), // clé -> rang dans les Top 10 serveur (semaine d'abord, puis jour) : badge des tuiles
  upcoming: /** @type {any[] | null} */ (null), // rangée « Prochainement » (homeEditorial)
  seasonEps: /** @type {{ n: number, eps: import('./ficheSections').SeasonEp[] } | null} */ (null), // saison affichée dans la fiche
  svcIO: /** @type {IntersectionObserver | null} */ (null), // observateur des rangées de la page service
  svc: /** @type {{ sv: import('./services').StreamingService, type: string } | null} */ (null), // service affiché (page service) et type choisi
  ctxMenu: /** @type {any} */ (null), // menu contextuel ouvert (ctxmenu.ts CtxMenu)
  ctxExtras: /** @type {Array<(t: any) => any[]> | undefined} */ (undefined), // entrées ajoutées au menu contextuel (registerCtxItems)
  dragRow: /** @type {{ r: HTMLElement & { _wt?: unknown }, x: number, sl: number, moved: boolean } | null} */ (null), // rangée en cours de glisser
  reordering: false, // affiche de « Ma liste » soulevée pour être déplacée (pas d'aperçu au survol)
  suppressClick: false,
  modalFocus: /** @type {HTMLElement | null} */ (null), // élément qui a ouvert la fenêtre (focus rendu à la fermeture)
};

/** Autres modules (suivis, notes…) ajoutent leurs entrées au menu contextuel : (cible) => [{ id, label, icon, run }]. Dans state.js (feuille) pour rester utilisable pendant le chargement des modules. */
export function registerCtxItems(fn) {
  (state.ctxExtras || (state.ctxExtras = [])).push(fn);
}
