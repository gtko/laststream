import { getAutoplay } from '../data/prefs';
import { isPlayerOpen, prelaunch } from '../player/sessionLoader';
import { dataSaver } from './constants';

type Request = Parameters<typeof prelaunch>[0];

export const FICHE_PRELAUNCH_MS = 400;
let timer: ReturnType<typeof setTimeout> | undefined;

export function stopFichePrelaunch(): void { clearTimeout(timer); }

export function armFichePrelaunch(request: () => Request | null): void {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (!getAutoplay() || dataSaver() || isPlayerOpen()) return;
    const r = request();
    if (r) prelaunch(r);
  }, FICHE_PRELAUNCH_MS);
}
