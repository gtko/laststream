/* « Cet élément a-t-il un menu de l'application ? » sans charger ui/ctxmenu.ts (et ses dépendances) : le menu
 * contextuel s'inscrit ici au démarrage. Utilisé par OK maintenu en mode TV (ui/tvHold.ts), chargé à part. */

let probe: (el: Element) => boolean = () => false;

/** Appelé une fois par ui/ctxmenu.ts. */
export function setCtxProbe(fn: (el: Element) => boolean): void {
  probe = fn;
}

export function hasCtxMenu(el: Element): boolean {
  return probe(el);
}
