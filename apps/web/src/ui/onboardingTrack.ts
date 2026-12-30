import { onAuthChange } from '../data/auth';
import { subscribe as onConfig } from '../data/config';
import { onDataEvent, type DataEvent } from '../data/events';
import { onboardingEligible, refreshAddonCount, setOnboardingHooks, trackOnboarding } from '../data/onboarding';
import { playMilestone } from '../data/onboardingCore';
import { userStore } from '../data/userStore';
import { getServers, MEDIA_SERVERS_CHANGED } from '../mediaServers/store';
import { isTvDevice } from './device';

function refreshCard(): void {
  if (!document.getElementById('onb-slot')) return;
  void import('./onboarding').then((m) => m.mountOnboarding(), () => undefined);
}

const reached = new Set<string>();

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

export function onMediaServers(): void {
  if (getServers().length > 0) void trackOnboarding('source_ajoutee', { etape: 'sources', type: 'mediatheque' });
  refreshCard();
}

export async function onConfigChange(): Promise<void> {
  if (!onboardingEligible()) return;
  const n = await refreshAddonCount();
  if (n > 0) void trackOnboarding('source_ajoutee', { etape: 'sources', type: 'extension' });
  refreshCard();
}

let started = false;

export function startOnboardingTrack(): void {
  if (started) return;
  started = true;
  setOnboardingHooks({ tv: isTvDevice, mediaServers: () => getServers().length });
  onDataEvent(onOnboardingData);
  globalThis.addEventListener?.(MEDIA_SERVERS_CHANGED, onMediaServers);
  onConfig(() => { void onConfigChange(); });
  onAuthChange(() => { reached.clear(); void onConfigChange(); });
}

export function resetOnboardingTrack(): void {
  reached.clear();
}
