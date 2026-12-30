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

export interface OnboardingEventProps {
  etape?: StepId;
  type?: 'extension' | 'mediatheque';
}

const KEY_PREFIX = 'laststream.onboarding.';
const sessionSent = new Set<string>();
const ONCE: ReadonlySet<OnboardingAppEvent> = new Set(['guide_affiche', 'guide_termine', 'source_ajoutee', 'film_lance', 'film_regarde']);

interface OnboardingHooks {
  tv: () => boolean;
  mediaServers: () => number;
}
let hooks: OnboardingHooks = { tv: () => false, mediaServers: () => 0 };
export const setOnboardingHooks = (h: OnboardingHooks): void => { hooks = h; };

export function onboardingPlatform(): 'web' | 'windows' | 'android' | 'tv' {
  if (hooks.tv()) return 'tv';
  if (isAndroidApp()) return 'android';
  return isShellEnvironment() ? 'windows' : 'web';
}

const storageKey = (): string => KEY_PREFIX + (auth.accountId || auth.username);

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
  } catch {}
}

export function updateSaved(fn: (s: OnboardingSaved) => OnboardingSaved): OnboardingSaved {
  const next = fn(readSaved());
  writeSaved(next);
  return next;
}

let addonCount: { config: string; count: number } | null = null;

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

export const knownAddonCount = (): number => (addonCount && addonCount.config === getConfig() ? addonCount.count : 0);

export function currentFacts(): OnboardingFacts {
  const played = userStore.continueWatching(1).length > 0 || userStore.watchedTitles().length > 0;
  return { profiles: auth.profiles.length, sources: hooks.mediaServers() + knownAddonCount(), played };
}

export function accountCreatedAt(): string {
  const dates = auth.profiles.map((p) => p.createdAt ?? '').filter((d) => d !== '').sort();
  return dates[0] ?? '';
}

export function onboardingState(now: number): { steps: StepState[]; view: GuideView; saved: OnboardingSaved } {
  const saved = readSaved();
  const steps = stepsOf(currentFacts(), saved);
  const view = onboardingEligible() ? guideView({ createdAt: accountCreatedAt(), now, kid: isKidProfile(), main: isMainProfile() }, steps, saved) : 'none';
  return { steps, view, saved };
}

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

export function resetOnboardingSession(): void {
  sessionSent.clear();
  addonCount = null;
}
