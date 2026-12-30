import { appFetch } from './crossFetch';
import { signOut } from './auth';
import { DEFAULT_BASE, getBase, getCustom, getMode, getSettings, isAndroidApp, PUBLIC_BASE, saveSettings, type ServerMode } from './config';
import { isLanHost } from './lan';
import { clearCache } from './transport';

export const PUBLIC_PROBE_MS = 5000;
const LAN_PROBE_MS = 3000;
const DEV_LOCAL_PROBE_MS = 1500;

export interface ServerContext {
  native: boolean;
  servedOrigin: string | null;
}

let servedOrigin: string | null = null;
export function setServedOrigin(origin: string | null): void {
  servedOrigin = origin;
}
export const getServedOrigin = (): string | null => servedOrigin;

let relaunch = (): void => location.reload();
export function setRelaunch(fn: () => void): void {
  relaunch = fn;
}

let devLocalProbe: boolean = import.meta.env.DEV;
export function setDevLocalProbe(enabled: boolean): void {
  devLocalProbe = enabled;
}

const currentContext = (): ServerContext => ({ native: isAndroidApp(), servedOrigin });

export const serverChoiceVisible = (ctx: ServerContext = currentContext()): boolean => ctx.native || ctx.servedOrigin !== null;

export const laststreamBase = (ctx: ServerContext = currentContext()): string => ctx.servedOrigin ?? PUBLIC_BASE;

export function effectiveBase(choice: { mode?: ServerMode; custom?: string; base: string }, ctx: ServerContext): string {
  if (choice.mode === 'custom' && choice.custom) return choice.custom;
  if (ctx.servedOrigin) return ctx.servedOrigin;
  if (ctx.native) return PUBLIC_BASE;
  return choice.base;
}

export async function probeHealth(base: string, timeoutMs: number): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await appFetch(`${base}/health`, { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) return false;
    const body = (await res.json().catch(() => null)) as { ok?: unknown } | null;
    return body?.ok === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function isLocalHttpBase(base: string): boolean {
  try {
    const u = new URL(base);
    return u.protocol === 'http:' && isLanHost(u.hostname);
  } catch {
    return false;
  }
}

export async function prepareServer(): Promise<boolean> {
  const ctx = currentContext();
  if (ctx.native && getMode() === undefined) {
    const legacy = getBase();
    if (!legacy) saveSettings({ mode: 'public' });
    else if (!isLocalHttpBase(legacy)) saveSettings({ mode: 'custom', custom: legacy });
    else if (await probeHealth(legacy, LAN_PROBE_MS)) saveSettings({ mode: 'custom', custom: legacy });
    else saveSettings({ mode: 'public', base: '', config: '' });
  }
  const s = getSettings();
  const next = effectiveBase(s, ctx);
  if (ctx.native && next === PUBLIC_BASE && s.base === '' && !(await probeHealth(PUBLIC_BASE, PUBLIC_PROBE_MS))) return false;
  if (next !== s.base) saveSettings({ base: next });
  if (!ctx.native && !ctx.servedOrigin && next === '') {
    const vierge = s.mode === undefined && s.base === '' && s.config === '' && !s.custom;
    if (devLocalProbe && vierge && (await probeHealth(DEFAULT_BASE, DEV_LOCAL_PROBE_MS))) {
      saveSettings({ base: DEFAULT_BASE });
    } else if (await probeHealth(PUBLIC_BASE, PUBLIC_PROBE_MS)) {
      saveSettings({ mode: 'public', base: PUBLIC_BASE });
    }
  }
  return true;
}

export function switchServer(next: { mode: ServerMode; custom?: string }, config?: string): boolean {
  const custom = next.custom !== undefined ? next.custom : getCustom();
  const before = getBase();
  const base = effectiveBase({ mode: next.mode, custom, base: before }, currentContext());
  if (base === before) {
    saveSettings({ mode: next.mode, custom, ...(config !== undefined ? { config } : {}) });
    return false;
  }
  saveSettings({ mode: next.mode, custom, base, config: config ?? '' });
  clearCache();
  signOut(true).catch(() => undefined);
  saveSettings({ config: config ?? '' });
  relaunch();
  return true;
}
