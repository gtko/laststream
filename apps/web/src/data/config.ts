import { Capacitor } from '@capacitor/core';
import { LastAddonError } from './errors';
import { cleartextAllowed } from './lan';
import { t } from '../i18n';

export const SETTINGS_STORAGE_KEY = 'laststream.lastaddon';
export const DEFAULT_BASE = 'http://localhost:7000';
export const PUBLIC_BASE = 'https://app.laststream.app';
const OFFICIAL_BASES = [PUBLIC_BASE, 'https://core.laststream.app', 'https://lastaddon-core.gtux-prog.workers.dev'];

export function isOfficialBase(base: string): boolean {
  try {
    const url = new URL(base.trim().replace(/\/+$/, ''));
    return OFFICIAL_BASES.includes(url.origin) && url.pathname === '/';
  } catch {
    return false;
  }
}

export type ServerMode = 'public' | 'custom';

export interface LastAddonSettings {
  base: string;
  config: string;
  mode?: ServerMode;
  custom?: string;
}

export type QueryValue = string | number | boolean | null | undefined;

const EMPTY: LastAddonSettings = { base: '', config: '' };

function readSettings(): LastAddonSettings {
  try {
    const raw = globalThis.localStorage?.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...EMPTY };
    const parsed = JSON.parse(raw) as Partial<LastAddonSettings> | null;
    const stored = typeof parsed?.base === 'string' ? parsed.base : '';
    const base = isAndroidApp() && stored && !cleartextAllowed(stored) ? '' : stored;
    const mode = parsed?.mode === 'public' || parsed?.mode === 'custom' ? parsed.mode : undefined;
    return {
      base,
      config: typeof parsed?.config === 'string' ? parsed.config : '',
      ...(mode ? { mode } : {}),
      custom: typeof parsed?.custom === 'string' ? parsed.custom : '',
    };
  } catch {
    return { ...EMPTY };
  }
}

let memoryOnly = false;

function writeSettings(settings: LastAddonSettings): void {
  if (memoryOnly) return;
  try {
    globalThis.localStorage?.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
  }
}

let settings: LastAddonSettings = readSettings();
const listeners = new Set<() => void>();

export function useMemorySettings(next: LastAddonSettings): void {
  memoryOnly = true;
  settings = { ...next };
  listeners.forEach((l) => l());
}

export function reloadSettings(): LastAddonSettings {
  settings = readSettings();
  return settings;
}

export function isAndroidApp(): boolean {
  try { return Capacitor.isNativePlatform(); } catch { return false; }
}

export function normalizeBase(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (trimmed === '') return '';
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new LastAddonError('invalid_base', t('Adresse lastAddon invalide.'));
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new LastAddonError('invalid_base', t('L’adresse lastAddon doit commencer par http ou https.'));
  }
  if (isAndroidApp() && !cleartextAllowed(trimmed)) {
    throw new LastAddonError('invalid_base', t('En http, l’adresse doit être celle d’un appareil de ton réseau local (par exemple http://192.168.1.20:7000). Sinon utilise https.'));
  }
  return trimmed;
}

export const getBase = (): string => settings.base;
export const getConfig = (): string => settings.config;
export const getSettings = (): LastAddonSettings => ({ ...settings });
export const getMode = (): ServerMode | undefined => settings.mode;
export const getCustom = (): string => settings.custom ?? '';
export const isConfigured = (): boolean => settings.base !== '' && settings.config !== '';

export function saveSettings(next: Partial<LastAddonSettings>): void {
  const merged: LastAddonSettings = {
    base: next.base !== undefined ? normalizeBase(next.base) : settings.base,
    config: next.config !== undefined ? next.config.trim() : settings.config,
    ...(next.mode !== undefined ? { mode: next.mode } : settings.mode ? { mode: settings.mode } : {}),
    custom: next.custom !== undefined ? (next.custom.trim() ? normalizeBase(next.custom) : '') : (settings.custom ?? ''),
  };
  settings = merged;
  writeSettings(merged);
  listeners.forEach((l) => l());
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function requireBase(): string {
  if (settings.base === '') throw new LastAddonError('not_configured', t('lastAddon n’est pas configuré.'));
  return settings.base;
}

const encodePath = (path: string): string =>
  path.split('/').filter((s) => s !== '').map((s) => encodeURIComponent(s)).join('/');

function buildQuery(query?: Record<string, QueryValue>): string {
  if (!query) return '';
  const params = new URLSearchParams();
  Object.keys(query).forEach((key) => {
    const value = query[key];
    if (value !== undefined && value !== null) params.append(key, String(value));
  });
  const s = params.toString();
  return s === '' ? '' : `?${s}`;
}

export function ltUrl(path: string, query?: Record<string, QueryValue>): string {
  if (!isConfigured()) throw new LastAddonError('not_configured', t('lastAddon n’est pas configuré.'));
  return `${settings.base}/${encodeURIComponent(settings.config)}/lt/${encodePath(path)}${buildQuery(query)}`;
}

export function addonUrl(path: string): string {
  if (!isConfigured()) throw new LastAddonError('not_configured', t('lastAddon n’est pas configuré.'));
  return `${settings.base}/${encodeURIComponent(settings.config)}/${path.replace(/^\/+/, '')}`;
}
