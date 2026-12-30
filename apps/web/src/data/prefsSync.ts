import {
  clearTrailerAutoplay, getAutoplay, getBandwidthSetting, getHideSpoilers, getRegion, getSensitiveRaw, getSkipPref, getTrailerAutoplayStored, setAutoplay,
  setBandwidthSetting, setHideSpoilers, setRegion, setSensitiveRaw, setSkipPref, setTrailerAutoplay,
} from './prefs';
import { clearDubOnly, getLangPrefs, normalizeLangPrefs, setLangPrefs, LANG_PREFS_KEY, type LangPrefs } from './langPrefs';
import { readCustomPalettes, readPalette, readTheme, resolveTheme, saveCustomPalettes, savePalette, saveTheme } from './theme';
import { DEFAULT_PALETTE_ID } from './palettes';
import { readBadges, writeBadges } from './badgesStore';
import { parseBadges } from './featuresCore';

export const MEMORY_SYNC_KEY = 'laststream.langmemory.sync';
export const MEMORY_SYNC_PENDING_KEY = 'laststream.langmemory.pending';

export type PrefsSnapshot = Record<string, unknown>;

function memorySync(): { langMemory?: unknown } {
  try {
    const raw = globalThis.localStorage?.getItem(MEMORY_SYNC_KEY);
    return raw ? { langMemory: JSON.parse(raw) } : {};
  } catch {
    return {};
  }
}

function langPrefsWithoutDubOnly(): Omit<LangPrefs, 'dubOnly'> {
  const { dubOnly: _gone, ...rest } = getLangPrefs();
  return rest;
}

export function snapshotPrefs(): PrefsSnapshot {
  const t = readTheme();
  const dubOnly = getLangPrefs().dubOnly;
  return {
    theme: { id: t.id, accent: t.accent },
    palette: readPalette().id,
    customPalettes: readCustomPalettes().map(({ name, colors, fontTitle, credit }) => ({ name, colors, fontTitle, credit })),
    region: getRegion().code,
    autoplay: getAutoplay(),
    bandwidth: getBandwidthSetting(),
    skipIntro: getSkipPref('intro'),
    skipRecap: getSkipPref('recap'),
    skipNext: getSkipPref('nextEpisode'),
    skipFiller: getSkipPref('filler'),
    lateNight: getSkipPref('lateNight'),
    hideSpoilers: getHideSpoilers(),
    sensitive: getSensitiveRaw() || undefined,
    trailerAutoplay: getTrailerAutoplayStored(),
    langPrefs: langPrefsWithoutDubOnly(),
    ...(dubOnly === undefined ? {} : { langDubOnly: dubOnly }),
    ...memorySync(),
    badges: readBadges(),
  };
}

export function applyPrefs(s: PrefsSnapshot): boolean {
  let any = false;
  if (s.theme && typeof s.theme === 'object') {
    const th = s.theme as { id?: unknown; accent?: unknown };
    saveTheme(resolveTheme(th.id, th.accent));
    any = true;
  }
  saveCustomPalettes(Array.isArray(s.customPalettes) ? s.customPalettes : []);
  if (typeof s.palette === 'string') { savePalette(s.palette); any = true; } else savePalette(DEFAULT_PALETTE_ID);
  if (typeof s.region === 'string') { setRegion(s.region); any = true; }
  if (typeof s.autoplay === 'boolean') { setAutoplay(s.autoplay); any = true; }
  if (s.bandwidth === 'auto' || typeof s.bandwidth === 'number') { setBandwidthSetting(s.bandwidth as 'auto' | number); any = true; }
  if (typeof s.skipIntro === 'boolean') { setSkipPref('intro', s.skipIntro); any = true; }
  if (typeof s.skipRecap === 'boolean') { setSkipPref('recap', s.skipRecap); any = true; }
  if (typeof s.skipNext === 'boolean') { setSkipPref('nextEpisode', s.skipNext); any = true; }
  if (typeof s.skipFiller === 'boolean') { setSkipPref('filler', s.skipFiller); any = true; }
  if (typeof s.lateNight === 'boolean') { setSkipPref('lateNight', s.lateNight); any = true; }
  if (typeof s.hideSpoilers === 'boolean') { setHideSpoilers(s.hideSpoilers); any = true; } else setHideSpoilers(false);
  if (typeof s.sensitive === 'string') { setSensitiveRaw(s.sensitive); any = true; } else setSensitiveRaw('');
  if (typeof s.trailerAutoplay === 'boolean') { setTrailerAutoplay(s.trailerAutoplay); any = true; } else clearTrailerAutoplay();
  if (s.langPrefs && typeof s.langPrefs === 'object' && !Array.isArray(s.langPrefs)) {
    try { globalThis.localStorage?.setItem(LANG_PREFS_KEY, JSON.stringify(normalizeLangPrefs(s.langPrefs))); any = true; } catch {}
  }
  if (typeof s.langDubOnly === 'boolean') setLangPrefs({ dubOnly: s.langDubOnly });
  else clearDubOnly();
  writeBadges(parseBadges(s.badges));
  try {
    if (s.langMemory && typeof s.langMemory === 'object') {
      globalThis.localStorage?.setItem(MEMORY_SYNC_KEY, JSON.stringify(s.langMemory));
      globalThis.localStorage?.setItem(MEMORY_SYNC_PENDING_KEY, '1');
      any = true;
    } else globalThis.localStorage?.removeItem(MEMORY_SYNC_KEY);
  } catch {}
  return any;
}
