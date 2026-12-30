import type { MaintenanceSetting } from '../user/app-settings.js';

const MAINTENANCE_CACHE_MS = 5_000;
const OFF: MaintenanceSetting = { enabled: false, message: '' };

export interface MaintenanceGate {
  current(): Promise<MaintenanceSetting>;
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
        cached = { value: cached?.value ?? OFF, at: now() };
      }
      return cached.value;
    },
    set(next) {
      cached = { value: next, at: now() };
    },
  };
}
