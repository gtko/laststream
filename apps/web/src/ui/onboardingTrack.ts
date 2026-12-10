/* Suivi des étapes du parcours d'accueil (« Premiers pas ») pendant que l'app tourne : premier film lancé puis regardé
 * (cinq minutes ou fin), première source ajoutée (médiathèque sur l'appareil ou extension de la configuration), profils
 * ajoutés. Chaque étape franchie part une fois au serveur (data/onboarding.ts, relais PostHog) et la carte de l'accueil
 * se met à jour. Les profils sont comptés par le serveur lui-même. Démarré par main.ts, jamais en mode démo. */
import { onAuthChange } from '../data/auth';
import { subscribe as onConfig } from '../data/config';
import { onDataEvent, type DataEvent } from '../data/events';
import { onboardingEligible, refreshAddonCount, setOnboardingHooks, trackOnboarding } from '../data/onboarding';
import { playMilestone } from '../data/onboardingCore';
import { userStore } from '../data/userStore';
import { getServers, MEDIA_SERVERS_CHANGED } from '../mediaServers/store';
import { isTvDevice } from './device';

/** Met à jour la carte de l'accueil si elle est affichée (module chargé à la demande). */
function refreshCard(): void {
  if (!document.getElementById('onb-slot')) return;
  void import('./onboarding').then((m) => m.mountOnboarding(), () => undefined);
}

/** Étapes de lecture déjà constatées pendant cette visite (évite de relire l'état à chaque seconde de lecture). */
const reached = new Set<string>();

/** Progression écrite : film lancé, puis regardé. */
export function onPlayProgress(key: string): void {
  if (reached.has('regarde') || !onboardingEligible()) return;
  const p = userStore.getProgress(key);
  if (!p) return;
  const step = playMilestone(p.position, !!p.finished);
  if (step === 'none') return;
  if (!reached.has('lance')) { reached.add('lance'); void trackOnboarding('film_lance', { etape: 'film' }); refreshCard(); }
  if (step === 'regarde') { reached.add('regarde'); void trackOnboarding('film_regarde', { etape: 'film' }); }
}

export function onOnboardingData(e: DataEvent): void {
  if (e.kind === 'progress' && e.key) onPlayProgress(e.key);
  else if (e.kind === 'player') refreshCard();
}

/** Médiathèque ajoutée sur l'appareil. */
export function onMediaServers(): void {
  if (getServers().length > 0) void trackOnboarding('source_ajoutee', { etape: 'sources', type: 'mediatheque' });
  refreshCard();
}

/** Configuration changée : extensions relues ; une extension activée compte comme une source. */
export async function onConfigChange(): Promise<void> {
  if (!onboardingEligible()) return;
  const n = await refreshAddonCount();
  if (n > 0) void trackOnboarding('source_ajoutee', { etape: 'sources', type: 'extension' });
  refreshCard();
}

let started = false;

/** Démarre le suivi (une fois). */
export function startOnboardingTrack(): void {
  if (started) return;
  started = true;
  setOnboardingHooks({ tv: isTvDevice, mediaServers: () => getServers().length });
  onDataEvent(onOnboardingData);
  globalThis.addEventListener?.(MEDIA_SERVERS_CHANGED, onMediaServers);
  onConfig(() => { void onConfigChange(); });
  onAuthChange(() => { reached.clear(); void onConfigChange(); });
}

/** Tests : état de départ. */
export function resetOnboardingTrack(): void {
  reached.clear();
}
