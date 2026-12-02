/* Synchro Trakt et Simkl automatique (LAST-1684) : à l'ouverture de l'app et au retour sur l'onglet, au plus une fois par quart
 * d'heure et par profil. Quand la synchro rapporte des changements, la bibliothèque et « Reprendre » sont relus. Silencieuse :
 * une erreur s'affiche seulement dans la carte du service, dans les réglages. */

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
    let changed = false;
    for (const service of ['trakt', 'simkl'] as const) {
      const st = services[service];
      if (!st?.available || !st.link) continue;
      const last = st.link.lastSyncAt ? Date.parse(st.link.lastSyncAt) : 0;
      if (!force && now - last < MIN_GAP_MS) continue;
      try {
        const res = await runSync(id, service);
        if (!res.unchanged && changedHere(res.counts)) changed = true;
      } catch {
        // Ce service est en panne ou à reconnecter : l'autre se synchronise quand même.
      }
    }
    if (changed && auth.profile?.id === id) await refreshRemote();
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
