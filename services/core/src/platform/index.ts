import type { KvCache, Platform, RuntimeEnv } from './types.js';

export type * from './types.js';

let active: Platform | undefined;

export function setPlatform(next: Platform): void {
  active = next;
}

export function platformInstalled(): boolean {
  return active !== undefined;
}

export function platform(): Platform {
  if (active === undefined) {
    throw new Error("plateforme non initialisée : setPlatform() doit être appelé par le point d'entrée");
  }
  return active;
}

export function sharedKvCache(namespace: string): KvCache | undefined {
  const active = platform();
  return active.capabilities.sharedState ? active.createKvCache(namespace) : undefined;
}

export function runtimeEnv(): RuntimeEnv {
  return platform().env;
}
