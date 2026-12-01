/* Synchro Trakt automatique (LAST-1684) : à l'ouverture de l'app et au retour sur l'onglet, au plus une fois par quart
 * d'heure et par profil. Quand la synchro rapporte des changements, la bibliothèque et « Reprendre » sont relus. Silencieuse :
 * une erreur s'affiche seulement dans la carte Trakt des réglages. */

import { auth, isServerMode, onAuthChange, refreshRemote } from './auth';
import { getSyncState, runSync, type SyncCounts } from './syncApi';

const MIN_GAP_MS = 15 * 60_000;
const lastRun = new Map<string, number>();
let running = false;

const changedHere = (c: SyncCounts): boolean => c.watchedIn + c.listIn + c.listRemovedIn + c.resumeIn > 0;

export async function syncNow(force = false): Promise<void> {
  if (running || !isServerMode() || !auth.profile) return;
  const id = auth.profile.id;
  const now = Date.now();
  if (!force && now - (lastRun.get(id) ?? 0) < MIN_GAP_MS) return;
  lastRun.set(id, now);
  running = true;
  try {
    const { services } = await getSyncState(id);
    const trakt = services.trakt;
    if (!trakt?.available || !trakt.link) return;
    const last = trakt.link.lastSyncAt ? Date.parse(trakt.link.lastSyncAt) : 0;
    if (!force && now - last < MIN_GAP_MS) return;
    const res = await runSync(id, 'trakt');
    if (!res.unchanged && changedHere(res.counts) && auth.profile?.id === id) await refreshRemote();
  } catch {
    // Hors ligne, serveur ancien sans /sync, synchro déjà en cours : on réessaiera au prochain passage.
  } finally {
    running = false;
  }
}

let started = false;

export function startSyncAuto(): void {
  if (started) return;
  started = true;
  void syncNow();
  onAuthChange(() => { void syncNow(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void syncNow(); });
}
