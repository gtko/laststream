import type { MaintenanceSetting } from '../user/app-settings.js';

/** Durée de conservation en mémoire de l'état de maintenance (une requête sur ~5 s lit le Durable Object, pas chacune). */
const MAINTENANCE_CACHE_MS = 5_000;
const OFF: MaintenanceSetting = { enabled: false, message: '' };

/** État de maintenance lu à travers un petit cache : l'écriture locale l'invalide tout de suite, les autres instances sous 5 s. */
export interface MaintenanceGate {
  current(): Promise<MaintenanceSetting>;
  /** Remplace l'état connu (après un changement des réglages). */
  set(next: MaintenanceSetting): void;
}

export function createMaintenanceGate(read: () => Promise<MaintenanceSetting>, now: () => number = Date.now): MaintenanceGate {
  let cached: { value: MaintenanceSetting; at: number } | undefined;
  return {
    async current() {
      if (cached !== undefined && now() - cached.at < MAINTENANCE_CACHE_MS) return cached.value;
      try {
        cached = { value: await read(), at: now() };
      } catch {
        // Lecture impossible : le service reste ouvert (ne jamais bloquer tout le monde sur une panne de lecture).
        cached = { value: cached?.value ?? OFF, at: now() };
      }
      return cached.value;
    },
    set(next) {
      cached = { value: next, at: now() };
    },
  };
}
