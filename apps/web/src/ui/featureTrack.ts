import { onAuthChange } from '../data/auth';
import { onFeatureUnlocked, type Unlocked } from '../data/features';

export const CHECK_DELAY_MS = 4000;

export function onUnlocked(u: Unlocked): void {
  if (!u.silent) void import('./featureToast').then((m) => m.showBadgeToast(u.id), () => undefined);
}

export function checkLater(silent = true): void {
  void import('./featureChecks').then((m) => m.runFeatureChecks(silent), () => undefined);
}

export const SETTINGS_DEBOUNCE_MS = 400;
let settingsTimer: ReturnType<typeof setTimeout> | undefined;
export function onSettingsInput(): void {
  if (!location.hash.startsWith('#/settings')) return;
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(() => checkLater(false), SETTINGS_DEBOUNCE_MS);
}

let started = false;

export function startFeatureTrack(): void {
  if (started) return;
  started = true;
  onFeatureUnlocked(onUnlocked);
  setTimeout(() => checkLater(), CHECK_DELAY_MS);
  onAuthChange(() => checkLater());
  document.addEventListener('change', onSettingsInput, true);
  document.addEventListener('click', onSettingsInput, true);
}
