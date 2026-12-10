/* Tableau des fonctions (#/fonctions) : déblocage d'un badge la première fois qu'un profil se sert d'une fonction.
 * Les écrans appellent `unlockFeature` au bon moment (pause analysée, page ouverte…) ; l'interface s'abonne pour montrer la
 * petite annonce « Badge débloqué ». Chaque déblocage part aussi au serveur, relayé à PostHog comme l'onboarding (sans
 * texte libre : l'identifiant de la fonction seulement). Jamais sur un profil enfant (la page n'existe pas pour lui). */
import { isKidProfile, isServerMode, pushPrefs } from './auth';
import { readBadges, writeBadges } from './badgesStore';
import { dayOf, routeFeature, unlock, type FeatureId } from './featuresCore';
import { call } from './userApi';

/** Gestes suivis dans PostHog (préfixe onboarding_ côté serveur). */
export type FeatureEvent = 'fonction_debloquee' | 'fonctions_ouvert' | 'fonction_essayee' | 'fonctions_widget_vu' | 'fonction_widget_essayee';

export interface Unlocked {
  id: FeatureId;
  /** Constaté sans geste de la personne (réglage déjà en place, page ouverte au démarrage) : pas d'annonce. */
  silent: boolean;
}

const listeners = new Set<(u: Unlocked) => void>();

/** Abonnement aux déblocages. Renvoie la fonction de désabonnement. */
export function onFeatureUnlocked(fn: (u: Unlocked) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Envoie un geste au serveur (compte connecté seulement). Un échec est sans gravité. */
export async function trackFeature(event: FeatureEvent, fonction?: FeatureId): Promise<boolean> {
  if (!isServerMode()) return false;
  try {
    // Module de l'onboarding chargé à part : le routeur importe ce fichier, qui doit rester léger au démarrage.
    const { onboardingPlatform } = await import('./onboarding');
    await call('/onboarding/event', { method: 'POST', body: { event, ...(fonction ? { fonction } : {}), plateforme: onboardingPlatform() } });
    return true;
  } catch {
    return false;
  }
}

/** Débloque le badge d'une fonction (une fois par profil). Vrai s'il vient d'être obtenu. */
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

/** Page ouverte (route du routeur) : débloque la fonction dont la visite vaut usage (Ce soir ?, Calendrier…). */
export function unlockRoute(r: { kind: string } | null): boolean {
  const id = r ? routeFeature(r.kind) : null;
  return id ? unlockFeature(id) : false;
}
