/* Guide TV (#/tv-live) à la télécommande. La grille est faite pour la souris : filtres en listes déroulantes, étoile de
 * favori sur chaque ligne, cases de programmes de quelques pixels, programmes déjà finis. En mode TV :
 * - les filtres sont masqués (la colonne des catégories suffit, la recherche passe par la recherche globale) ;
 * - l'étoile, les cases trop étroites pour être lues et les programmes finis sont sautés (spatial.ts, REMOTE_SKIP) :
 *   Droite depuis une chaîne mène au programme en cours, puis aux suivants ;
 * - choisir un programme affiche son détail en haut, OK lance la chaîne, OK maintenu ouvre le menu (favoris, tvHold.ts). */

import { t } from '../i18n';
import { onFocusSettle } from './focusSettle';

const isTv = (): boolean => document.documentElement.dataset.device === 'tv';
/** Délai d'arrêt du focus avant de peindre le détail du programme (pas de travail pendant un parcours rapide). */
const GUIDE_SETTLE_MS = 200;

/** Case plus étroite que ça (px) : titre illisible, jamais un arrêt de la télécommande. */
export const TINY_CELL_PX = 48;

/** Attributs d'une case de programme : `data-past` (fini) et `data-tiny` (trop étroite). Secondes Unix. */
export function cellFlags(stop: number, widthPx: number, now: number): string {
  return (stop <= now ? ' data-past' : '') + (widthPx < TINY_CELL_PX ? ' data-tiny' : '');
}

/** Phrase d'aide au-dessus de la grille, selon l'appareil. */
export function guideHint(): string {
  return isTv()
    ? t('Choisis un programme : OK lance la chaîne, OK maintenu pour les favoris.')
    : t('Sélectionne un programme pour voir le détail. Entrée lance la chaîne.');
}

/** En TV, le programme choisi à la télécommande montre son détail après un court arrêt du focus (200 ms). */
export function watchGuideFocus(root: HTMLElement, show: (chId: string, start: string) => void): () => void {
  return onFocusSettle((el) => {
    if (!isTv() || !root.contains(el)) return;
    const cell = el.closest<HTMLElement>('[data-tvprog]');
    if (!cell) return;
    const [chId = '', start = ''] = (cell.dataset.tvprog || '').split('|');
    show(chId, start);
  }, GUIDE_SETTLE_MS);
}
