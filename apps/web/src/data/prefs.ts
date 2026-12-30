import { t } from '../i18n';
function read(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
  }
}

const AUTOPLAY_STORAGE_KEY = 'laststream.autoplay';
export const getAutoplay = (): boolean => read(AUTOPLAY_STORAGE_KEY) !== '0';
export const setAutoplay = (enabled: boolean): void => write(AUTOPLAY_STORAGE_KEY, enabled ? '1' : '0');

const UI_UPDATE_NOTIFY_KEY = 'laststream.uiupdate.notify';
const UI_UPDATE_AUTO_KEY = 'laststream.uiupdate.auto';
export const getUiUpdateNotify = (): boolean => read(UI_UPDATE_NOTIFY_KEY) !== '0';
export const setUiUpdateNotify = (enabled: boolean): void => write(UI_UPDATE_NOTIFY_KEY, enabled ? '1' : '0');
export const getUiUpdateAuto = (): boolean => read(UI_UPDATE_AUTO_KEY) === '1';
export const setUiUpdateAuto = (enabled: boolean): void => write(UI_UPDATE_AUTO_KEY, enabled ? '1' : '0');

const BANDWIDTH_SETTING_KEY = 'laststream.bandwidth.setting';
export const BANDWIDTH_PRESETS_MBPS: readonly number[] = [2, 5, 10, 20, 50, 100];
export type BandwidthSetting = 'auto' | number;

export function getBandwidthSetting(): BandwidthSetting {
  const raw = read(BANDWIDTH_SETTING_KEY);
  if (raw === null || raw === 'auto') return 'auto';
  const mbps = Number(raw);
  return Number.isFinite(mbps) && mbps > 0 ? mbps : 'auto';
}
export const setBandwidthSetting = (value: BandwidthSetting): void =>
  write(BANDWIDTH_SETTING_KEY, value === 'auto' ? 'auto' : String(value));

const RESOLUTION_CAP_KEY = 'laststream.maxResolution';
export type ResolutionCap = 'auto' | '720p' | '1080p' | '1440p' | '2160p';
export const RESOLUTION_CAPS: readonly ResolutionCap[] = ['auto', '720p', '1080p', '1440p', '2160p'];
export function getResolutionCap(): ResolutionCap {
  const raw = read(RESOLUTION_CAP_KEY);
  return RESOLUTION_CAPS.find((c) => c === raw) ?? 'auto';
}
export const setResolutionCap = (value: ResolutionCap): void => write(RESOLUTION_CAP_KEY, value);

export type SkipPrefName = 'intro' | 'recap' | 'nextEpisode' | 'filler' | 'lateNight';
const SKIP_PREF_DEFAULTS: Readonly<Record<SkipPrefName, boolean>> = { intro: false, recap: false, nextEpisode: true, filler: false, lateNight: true };
const skipPrefKey = (name: SkipPrefName): string => `laststream.skip.${name}`;
export function getSkipPref(name: SkipPrefName): boolean {
  const raw = read(skipPrefKey(name));
  return raw === null ? SKIP_PREF_DEFAULTS[name] : raw === '1';
}
export const setSkipPref = (name: SkipPrefName, enabled: boolean): void => write(skipPrefKey(name), enabled ? '1' : '0');

const SPOILERS_KEY = 'laststream.hideSpoilers';
export const getHideSpoilers = (): boolean => read(SPOILERS_KEY) === '1';
export const setHideSpoilers = (on: boolean): void => write(SPOILERS_KEY, on ? '1' : '0');

const ORIGINAL_TITLES_KEY = 'laststream.originalTitles';
export const getOriginalTitles = (): boolean => read(ORIGINAL_TITLES_KEY) === '1';
export const setOriginalTitles = (on: boolean): void => write(ORIGINAL_TITLES_KEY, on ? '1' : '0');

const SENSITIVE_KEY = 'laststream.sensitive';
export const getSensitiveRaw = (): string => read(SENSITIVE_KEY) || '';
export const setSensitiveRaw = (v: string): void => write(SENSITIVE_KEY, v);

const TRAILER_AUTOPLAY_KEY = 'laststream.trailerAutoplay';
export const getTrailerAutoplayStored = (): boolean | undefined => {
  const raw = read(TRAILER_AUTOPLAY_KEY);
  return raw === null ? undefined : raw === '1';
};
export const setTrailerAutoplay = (enabled: boolean): void => write(TRAILER_AUTOPLAY_KEY, enabled ? '1' : '0');
export const clearTrailerAutoplay = (): void => {
  try { globalThis.localStorage?.removeItem(TRAILER_AUTOPLAY_KEY); } catch {}
};
export const getTrailerAutoplay = (kid: boolean): boolean => {
  const stored = getTrailerAutoplayStored();
  return stored === undefined ? !kid : stored;
};

const REGION_STORAGE_KEY = 'laststream.region';
export interface Region {
  code: string;
  label: string;
  where: string;
}
export const REGIONS: readonly Region[] = [
  { code: 'FR', label: t('France'), where: t('en France') },
  { code: 'CH', label: t('Suisse'), where: t('en Suisse') },
  { code: 'BE', label: t('Belgique'), where: t('en Belgique') },
  { code: 'CA', label: t('Canada'), where: t('au Canada') },
  { code: 'LU', label: t('Luxembourg'), where: t('au Luxembourg') },
];
const DEFAULT_REGION = 'FR';

export function getRegion(): Region {
  const code = read(REGION_STORAGE_KEY);
  return REGIONS.find((r) => r.code === code) ?? REGIONS.find((r) => r.code === DEFAULT_REGION)!;
}
export const setRegion = (code: string): void => {
  if (REGIONS.some((r) => r.code === code)) write(REGION_STORAGE_KEY, code);
};

const VIDEO_LANG_KEY = 'laststream.videolang';
export const VIDEO_LANGS: ReadonlyArray<readonly [string, string]> = [
  ['fr', t('Français')], ['en', t('English')], ['es', t('Español')], ['de', t('Deutsch')], ['it', t('Italiano')],
];
export interface VideoLang {
  lang: string;
  tag: string;
  country: string;
}

export function getVideoLang(): VideoLang {
  const region = getRegion().code;
  const chosen = read(VIDEO_LANG_KEY);
  const lang = VIDEO_LANGS.some(([c]) => c === chosen) ? (chosen as string) : 'fr';
  const country = lang === 'fr' ? (region === 'CA' ? 'CA' : 'FR') : (({ en: 'US', es: 'ES', de: 'DE', it: 'IT' } as Record<string, string>)[lang] ?? 'US');
  return { lang, tag: `${lang}-${country}`, country };
}
export const setVideoLang = (code: string): void => {
  if (code === 'auto') {
    try { globalThis.localStorage?.removeItem(VIDEO_LANG_KEY); } catch {}
  } else if (VIDEO_LANGS.some(([c]) => c === code)) write(VIDEO_LANG_KEY, code);
};
export const getVideoLangSetting = (): string => {
  const v = read(VIDEO_LANG_KEY);
  return VIDEO_LANGS.some(([c]) => c === v) ? (v as string) : 'auto';
};

const EXTERNAL_PLAYER_KEY = 'laststream.externalPlayer';
const PREFERRED_EXTERNAL_KEY = 'laststream.preferredExternal';
export const getExternalPlayer = (): string => read(EXTERNAL_PLAYER_KEY) ?? '';
export const setExternalPlayer = (id: string): void => write(EXTERNAL_PLAYER_KEY, id);
export const getPreferredExternal = (): string => read(PREFERRED_EXTERNAL_KEY) || 'vlc';
export const setPreferredExternal = (id: string): void => write(PREFERRED_EXTERNAL_KEY, id);

const DESKTOP_ENGINE_KEY = 'laststream.desktopEngine';
export type DesktopEngine = 'auto' | 'mpv' | 'libvlc';
export const getDesktopEngine = (): DesktopEngine => {
  const v = read(DESKTOP_ENGINE_KEY);
  return v === 'mpv' || v === 'libvlc' ? v : 'auto';
};
export const setDesktopEngine = (engine: DesktopEngine): void => write(DESKTOP_ENGINE_KEY, engine === 'mpv' || engine === 'libvlc' ? engine : 'auto');
