/* Port du prototype (voir tools/port-prototype.mjs). */
import type { Json } from '../data/lt';
import type { MediaEl, Preview } from './preview';
import type { PersonPage } from './person';
import type { SeasonEp } from './ficheSections';
import type { StreamingService } from './services';

export const state = {
  status: 'loading', // loading | ready | error
  data: (null as Json), // données de l'accueil (home.ts loadHome, kids.ts loadKidsHome)
  details: new Map(), // clé -> détail léger (mise en avant)
  byKey: new Map(), // clé -> élément canonique
  ai: ({ status: 'idle', items: [] } as { status: string, items: Json[], date?: string }),
  dwell: { timer: (null as ReturnType<typeof setTimeout> | null), el: (null as MediaEl | null) },
  preview: (null as Preview | null),
  lastFocus: (null as Element | null), // élément qui a ouvert la vue détail (focus rendu au retour)
  inDetail: false,
  homeScroll: 0,
  depth: 0, // 1 si la fiche a été ouverte depuis l'accueil (history.back() y revient)
  token: 0, // jeton de rendu de la fiche
  ficheKey: '',
  ficheName: '', // nom du titre affiché (tiroir « Sources »)
  model: (null as Json), // titre de la fiche ouverte (modèle de catalogue), null hors fiche
  searchQ: '', // requête de la page Recherche (search.ts), rendue au retour
  kind: '', // page affichée dans la vue détail (library, fiche, calendar…), vide à l'accueil
  libView: ({ type: 'all', sort: 'date' } as { type: string, sort: string, avail?: boolean }),
  libMode: 'later', // onglet de « Ma liste » : « later » (À regarder plus tard), « library » (Ma bibliothèque) ou « watched » (Vus)
  scrolls: new Map(), curHash: '', popping: false, restoreY: null as number | null, pp: (null as PersonPage | null),
  top10: new Map(), // clé -> rang dans le Top 10 du jour (serveur) : titres déjà affichés à l'accueil
  topBadge: new Map(), // clé -> rang dans les Top 10 serveur (semaine d'abord, puis jour) : badge des tuiles
  upcoming: (null as Json[] | null), // rangée « Prochainement » (homeEditorial)
  seasonEps: (null as { n: number, eps: SeasonEp[] } | null), // saison affichée dans la fiche
  svcIO: (null as IntersectionObserver | null), // observateur des rangées de la page service
  svc: (null as { sv: StreamingService, type: string } | null), // service affiché (page service) et type choisi
  ctxMenu: (null as Json), // menu contextuel ouvert (ctxmenu.ts CtxMenu)
  ctxExtras: (undefined as Array<(t: Json) => Json[]> | undefined), // entrées ajoutées au menu contextuel (registerCtxItems)
  dragRow: (null as { r: HTMLElement & { _wt?: unknown }, x: number, sl: number, moved: boolean } | null), // rangée en cours de glisser
  reordering: false, // affiche de « Ma liste » soulevée pour être déplacée (pas d'aperçu au survol)
  suppressClick: false,
  modalFocus: (null as HTMLElement | null), // élément qui a ouvert la fenêtre (focus rendu à la fermeture)
};

/** Autres modules (suivis, notes…) ajoutent leurs entrées au menu contextuel : (cible) => [{ id, label, icon, run }]. Dans state.ts (feuille) pour rester utilisable pendant le chargement des modules. */
export function registerCtxItems(fn: (t: Json) => Json[]) {
  (state.ctxExtras || (state.ctxExtras = [])).push(fn);
}
