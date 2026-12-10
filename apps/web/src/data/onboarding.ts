/* Parcours d'accueil (« Premiers pas ») : état retenu sur l'appareil, faits constatés (profils, sources, lecture) et envoi
 * des étapes au serveur, qui les relaie à PostHog au nom du compte (identifiant pseudonyme, voir
 * services/core/src/user/onboarding/track.ts). Règles pures dans onboardingCore.ts.
 * Compte connecté seulement (mode serveur), jamais pour un profil enfant. */
import { auth, isKidProfile, isMainProfile, isProfileLocked, isServerMode } from './auth';
import { getConfig, isAndroidApp } from './config';
import { decodeConfig } from './configApi';
import { userStore } from './userStore';
import { call } from './userApi';
import { isShellEnvironment } from '../player/shell';
import {
  EMPTY_SAVED,
  guideView,
  markSent,
  parseSaved,
  stepsOf,
  type GuideView,
  type OnboardingFacts,
  type OnboardingSaved,
  type StepId,
  type StepState,
} from './onboardingCore';

/** Gestes et étapes que l'app signale (liste fermée, vérifiée par le serveur). */
export type OnboardingAppEvent =
  | 'guide_affiche'
  | 'guide_ouvert'
  | 'etape_ouverte'
  | 'video_vue'
  | 'montre_moi'
  | 'etape_passee'
  | 'guide_ferme'
  | 'guide_termine'
  | 'source_ajoutee'
  | 'film_lance'
  | 'film_regarde';

/** Propriétés d'un événement (valeurs fermées). */
export interface OnboardingEventProps {
  etape?: StepId;
  type?: 'extension' | 'mediatheque';
}

const KEY_PREFIX = 'laststream.onboarding.';
/** Gestes répétables (fenêtre ouverte, vidéo vue…) : un envoi par étape et par session suffit à l'entonnoir. */
const sessionSent = new Set<string>();
/** Événements qui ne partent qu'une fois par compte (étapes franchies). */
const ONCE: ReadonlySet<OnboardingAppEvent> = new Set(['guide_affiche', 'guide_termine', 'source_ajoutee', 'film_lance', 'film_regarde']);

/** Ce que seule l'interface sait : appareil TV (télécommande), médiathèques enregistrées sur l'appareil. */
interface OnboardingHooks {
  tv: () => boolean;
  mediaServers: () => number;
}
let hooks: OnboardingHooks = { tv: () => false, mediaServers: () => 0 };
export const setOnboardingHooks = (h: OnboardingHooks): void => { hooks = h; };

/** Plateforme de l'app, telle que le serveur l'accepte (aussi pour le tableau des fonctions, data/features.ts). */
export function onboardingPlatform(): 'web' | 'windows' | 'android' | 'tv' {
  if (hooks.tv()) return 'tv';
  if (isAndroidApp()) return 'android';
  return isShellEnvironment() ? 'windows' : 'web';
}

const storageKey = (): string => KEY_PREFIX + (auth.accountId || auth.username);

/** Le parcours concerne ce compte et ce profil : connecté, profil principal adulte, session non verrouillée. */
export const onboardingEligible = (): boolean => isServerMode() && !isKidProfile() && isMainProfile() && !isProfileLocked() && !!(auth.accountId || auth.username);

export function readSaved(): OnboardingSaved {
  try {
    return parseSaved(globalThis.localStorage?.getItem(storageKey()) ?? null);
  } catch {
    return EMPTY_SAVED;
  }
}

export function writeSaved(s: OnboardingSaved): void {
  try {
    globalThis.localStorage?.setItem(storageKey(), JSON.stringify(s));
  } catch { /* stockage plein ou refusé : l'état revient à zéro au prochain lancement, sans gravité */ }
}

/** Modifie l'état retenu. */
export function updateSaved(fn: (s: OnboardingSaved) => OnboardingSaved): OnboardingSaved {
  const next = fn(readSaved());
  writeSaved(next);
  return next;
}

/** Sources de l'extension lues dans la configuration chiffrée (une lecture par configuration). */
let addonCount: { config: string; count: number } | null = null;

/** Extensions activées de la configuration en cours (relue au serveur quand elle change ; 0 en cas d'échec). */
export async function refreshAddonCount(): Promise<number> {
  const config = getConfig();
  if (!config) return 0;
  if (addonCount?.config === config) return addonCount.count;
  const cfg = await decodeConfig(config);
  const list = Array.isArray(cfg?.sources) ? (cfg.sources as Array<{ enabled?: boolean; url?: string; type?: string }>) : [];
  const count = list.filter((x) => x.enabled !== false && (x.type !== 'upstream' || !!x.url)).length;
  if (cfg) addonCount = { config, count };
  return count;
}

/** Nombre d'extensions connu sans appel réseau (dernière lecture de la configuration en cours). */
export const knownAddonCount = (): number => (addonCount && addonCount.config === getConfig() ? addonCount.count : 0);

/** Faits constatés sur l'appareil et le compte. */
export function currentFacts(): OnboardingFacts {
  const played = userStore.continueWatching(1).length > 0 || userStore.watchedTitles().length > 0;
  return { profiles: auth.profiles.length, sources: hooks.mediaServers() + knownAddonCount(), played };
}

/** Date de création du compte : celle du plus ancien profil (le profil principal est créé avec le compte). */
export function accountCreatedAt(): string {
  const dates = auth.profiles.map((p) => p.createdAt ?? '').filter((d) => d !== '').sort();
  return dates[0] ?? '';
}

/** Étapes et vue de l'accueil, maintenant. */
export function onboardingState(now: number): { steps: StepState[]; view: GuideView; saved: OnboardingSaved } {
  const saved = readSaved();
  const steps = stepsOf(currentFacts(), saved);
  const view = onboardingEligible() ? guideView({ createdAt: accountCreatedAt(), now, kid: isKidProfile(), main: isMainProfile() }, steps, saved) : 'none';
  return { steps, view, saved };
}

/**
 * Signale un geste ou une étape au serveur. Les étapes franchies partent une fois par compte (retenu sur l'appareil),
 * les gestes une fois par session. Sans compte : rien. Un échec est sans gravité (pas de relance).
 */
export async function trackOnboarding(event: OnboardingAppEvent, props: OnboardingEventProps = {}): Promise<boolean> {
  if (!onboardingEligible()) return false;
  const tag = event + (props.etape ? ':' + props.etape : '');
  if (ONCE.has(event)) {
    const next = markSent(readSaved(), tag);
    if (next === null) return false;
    writeSaved(next);
  } else {
    if (sessionSent.has(tag)) return false;
    sessionSent.add(tag);
  }
  const version = typeof __APP_VERSION__ === 'string' && /^\d{1,3}\.\d{1,3}\.\d{1,4}$/.test(__APP_VERSION__) ? __APP_VERSION__ : undefined;
  try {
    await call('/onboarding/event', { method: 'POST', body: { event, ...props, plateforme: onboardingPlatform(), ...(version ? { version } : {}) } });
    return true;
  } catch {
    return false;
  }
}

/** Tests : oublie les gestes de la session et la configuration lue. */
export function resetOnboardingSession(): void {
  sessionSent.clear();
  addonCount = null;
}
