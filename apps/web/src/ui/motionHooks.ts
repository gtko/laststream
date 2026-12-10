/* Points d'accroche du mouvement de l'interface. ui/motion.js (et sa feuille) est chargé à part, juste après le démarrage,
 * pour ne pas peser sur le premier chargement (budget gzip) : il remplace ces fonctions, sans effet tant qu'il n'est pas là. */
interface MotionHooks {
  /** Écran qui s'ouvre. */
  enterView(el: HTMLElement): void;
  /** Retour à l'accueil. */
  returnView(el: HTMLElement): void;
  /** Chargement d'une page : renvoie la fonction qui le termine. */
  navProgress(): () => void;
  /** Changement d'adresse : transition partagée affiche → fiche (ui/viewMorph.js). */
  nav(route: () => void): void;
}
export const motionHooks: MotionHooks = {
  enterView: () => {},
  returnView: () => {},
  navProgress: () => () => {},
  nav: (route) => route(),
};
