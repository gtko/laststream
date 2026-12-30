import { DEFAULT_BASE, getBase, getConfig, getSettings, isAndroidApp, PUBLIC_BASE, saveSettings } from './config';
import { encodeConfig } from './configApi';

export const CONFIG_SETTING_KEY = 'lastaddonConfig';
export const CONFIG_OWNER_KEY = 'laststream.configOwner';
const ACCOUNT_CACHE_PREFIXES = ['laststream.homeFilters.', 'laststream.aiRecs.', 'laststream.player.launch.'];
const MAX_VALUE_BYTES = 4096;

export function configForAccount(config: string): string | null {
  const c = config.trim();
  if (!c) return null;
  return new TextEncoder().encode(c).length <= MAX_VALUE_BYTES ? c : null;
}

export async function servedByLastAddon(timeoutMs = 2500): Promise<boolean> {
  if (typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return false;
  const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (cap?.isNativePlatform?.()) return false;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${location.origin}/health`, { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) return false;
    const body = (await res.json().catch(() => null)) as { ok?: unknown } | null;
    return body?.ok === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function ensureDefaultConfig(): Promise<boolean> {
  if (getConfig()) return true;
  if (!getBase()) return false;
  try {
    saveSettings({ config: await encodeConfig({}) });
    return true;
  } catch {
    return false;
  }
}

export async function reconcileConfig(
  accountSettings: Record<string, unknown>,
): Promise<'pulled' | 'push' | 'none'> {
  const remote = accountSettings[CONFIG_SETTING_KEY];
  const local = getSettings();
  if (local.config) {
    if (typeof remote !== 'string' || !remote.trim()) return configForAccount(local.config) ? 'push' : 'none';
    if (remote.trim() === local.config.trim()) return 'none';
    saveSettings({ config: remote.trim() });
    return 'pulled';
  }
  if (typeof remote !== 'string' || !remote.trim()) {
    return (await ensureDefaultConfig()) && configForAccount(getConfig()) ? 'push' : 'none';
  }
  const base = local.mode === 'custom' && local.custom
    ? local.custom
    : (await servedByLastAddon()) ? location.origin : local.base || (isAndroidApp() ? PUBLIC_BASE : DEFAULT_BASE);
  saveSettings({ base, config: remote });
  return 'pulled';
}

function getConfigOwner(): string {
  try { return globalThis.localStorage?.getItem(CONFIG_OWNER_KEY) ?? ''; } catch { return ''; }
}

function setConfigOwner(username: string): void {
  try {
    if (username) globalThis.localStorage?.setItem(CONFIG_OWNER_KEY, username);
    else globalThis.localStorage?.removeItem(CONFIG_OWNER_KEY);
  } catch {}
}

export function clearLocalAccountData(): void {
  saveSettings({ config: '' });
  setConfigOwner('');
  clearAccountCaches();
}

function clearAccountCaches(): void {
  try {
    const s = globalThis.localStorage;
    if (!s) return;
    for (let i = s.length - 1; i >= 0; i -= 1) {
      const k = s.key(i);
      if (k && ACCOUNT_CACHE_PREFIXES.some((p) => k.startsWith(p))) s.removeItem(k);
    }
  } catch {}
}

export function claimLocalConfig(username: string, adoptUnowned = false): void {
  const owner = getConfigOwner();
  if (owner !== username && !(owner === '' && adoptUnowned)) {
    saveSettings({ config: '' });
    clearAccountCaches();
  }
  setConfigOwner(username);
}
