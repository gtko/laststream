/* Fiche ouverte : la lecture du titre se prépare sans attendre que « Lecture » soit survolé ou sélectionné. À l'ouverture, la
 * sélection va au titre de la fiche : à la souris et au toucher, rien d'autre ne lancerait la préparation (player/prelaunch.ts). */
import { getAutoplay } from '../data/prefs';
import { isPlayerOpen, prelaunch } from '../player/sessionLoader';
import { dataSaver } from './constants';

type Request = Parameters<typeof prelaunch>[0];

/** Une fiche refermée aussitôt ne lance aucune recherche. */
export const FICHE_PRELAUNCH_MS = 400;
let timer: ReturnType<typeof setTimeout> | undefined;

export function stopFichePrelaunch(): void { clearTimeout(timer); }

/** `request` est lue au dernier moment : null si la fiche a changé ou si son titre n'est pas jouable. */
export function armFichePrelaunch(request: () => Request | null): void {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (!getAutoplay() || dataSaver() || isPlayerOpen()) return;
    const r = request();
    if (r) prelaunch(r);
  }, FICHE_PRELAUNCH_MS);
}
