import { isKidProfile, isServerMode, pushPrefs } from './auth';
import { readBadges, writeBadges } from './badgesStore';
import { dayOf, routeFeature, unlock, type FeatureId } from './featuresCore';
import { call } from './userApi';

export type FeatureEvent = 'fonction_debloquee' | 'fonctions_ouvert' | 'fonction_essayee' | 'fonctions_widget_vu' | 'fonction_widget_essayee';

export interface Unlocked {
  id: FeatureId;
  silent: boolean;
}

const listeners = new Set<(u: Unlocked) => void>();

export function onFeatureUnlocked(fn: (u: Unlocked) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function trackFeature(event: FeatureEvent, fonction?: FeatureId): Promise<boolean> {
  if (!isServerMode()) return false;
  try {
    const { onboardingPlatform } = await import('./onboarding');
    await call('/onboarding/event', { method: 'POST', body: { event, ...(fonction ? { fonction } : {}), plateforme: onboardingPlatform() } });
    return true;
  } catch {
    return false;
  }
}

export function unlockFeature(id: FeatureId, opts: { silent?: boolean; now?: number } = {}): boolean {
  if (isKidProfile()) return false;
  const next = unlock(readBadges(), id, dayOf(opts.now ?? Date.now()));
  if (!next) return false;
  writeBadges(next);
  pushPrefs();
  const u: Unlocked = { id, silent: !!opts.silent };
  for (const fn of listeners) fn(u);
  void trackFeature('fonction_debloquee', id);
  return true;
}

export function unlockRoute(r: { kind: string } | null): boolean {
  const id = r ? routeFeature(r.kind) : null;
  return id ? unlockFeature(id) : false;
}
