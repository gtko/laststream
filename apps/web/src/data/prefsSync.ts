import {
  clearTrailerAutoplay, getAutoplay, getBandwidthSetting, getHideSpoilers, getRegion, getSensitiveRaw, getSkipPref, getTrailerAutoplayStored, setAutoplay,
  setBandwidthSetting, setHideSpoilers, setRegion, setSensitiveRaw, setSkipPref, setTrailerAutoplay,
} from './prefs';
import { clearDubOnly, getLangPrefs, normalizeLangPrefs, setLangPrefs, LANG_PREFS_KEY, type LangPrefs } from './langPrefs';
import { readCustomPalettes, readPalette, readTheme, resolveTheme, saveCustomPalettes, savePalette, saveTheme } from './theme';
import { DEFAULT_PALETTE_ID } from './palettes';
import { readBadges, writeBadges } from './badgesStore';
import { parseBadges } from './featuresCore';

/**
 * Langues retenues par série (player/memory.ts) : copie des plus récentes, envoyée telle quelle au compte ; celle reçue
 * du compte est fusionnée par le lecteur à sa prochaine lecture (`MEMORY_SYNC_PENDING_KEY`).
 */
export const MEMORY_SYNC_KEY = 'laststream.langmemory.sync';
export const MEMORY_SYNC_PENDING_KEY = 'laststream.langmemory.pending';

/** Préférences synchronisées avec les réglages du profil (GET/PUT /user/profiles/:id/settings). */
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
    // Ambiance (thème complet) : absente = Laststream.
    palette: readPalette().id,
    // Ambiances créées ou importées (au plus 8, quelques centaines d'octets chacune).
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
    sensitive: getSensitiveRaw() || undefined, // JSON brut, relu par sensitivePrefs.ts
    // Absent tant que le profil n'a pas réglé l'option : le défaut (profil enfant ou non) s'applique alors.
    trailerAutoplay: getTrailerAutoplayStored(),
    // Langues audio / sous-titres du profil (petit objet : bien sous la limite de 4 Ko par valeur).
    langPrefs: langPrefsWithoutDubOnly(),
    // « Toujours dans ma langue » à part : le parent l'écrit depuis l'éditeur d'un profil enfant sans toucher au reste.
    ...(dubOnly === undefined ? {} : { langDubOnly: dubOnly }),
    // Langues retenues par série (choix manuels pendant la lecture), les plus récentes : suivent le profil d'un appareil à l'autre.
    ...memorySync(),
    // Badges du tableau des fonctions (#/fonctions) : une trentaine de dates au plus, bien sous la limite de 4 Ko.
    badges: readBadges(),
  };
}

/** Applique les réglages du serveur au stockage local. Renvoie vrai si au moins une valeur a été appliquée. */
export function applyPrefs(s: PrefsSnapshot): boolean {
  let any = false;
  if (s.theme && typeof s.theme === 'object') {
    const th = s.theme as { id?: unknown; accent?: unknown };
    saveTheme(resolveTheme(th.id, th.accent));
    any = true;
  }
  // Ambiances personnelles d'abord : l'ambiance choisie peut en être une. Sans valeur : aucune (jamais celles d'un autre profil).
  saveCustomPalettes(Array.isArray(s.customPalettes) ? s.customPalettes : []);
  // Sans ambiance pour ce profil : Laststream (jamais celle d'un autre profil).
  if (typeof s.palette === 'string') { savePalette(s.palette); any = true; } else savePalette(DEFAULT_PALETTE_ID);
  if (typeof s.region === 'string') { setRegion(s.region); any = true; }
  if (typeof s.autoplay === 'boolean') { setAutoplay(s.autoplay); any = true; }
  if (s.bandwidth === 'auto' || typeof s.bandwidth === 'number') { setBandwidthSetting(s.bandwidth as 'auto' | number); any = true; }
  if (typeof s.skipIntro === 'boolean') { setSkipPref('intro', s.skipIntro); any = true; }
  if (typeof s.skipRecap === 'boolean') { setSkipPref('recap', s.skipRecap); any = true; }
  if (typeof s.skipNext === 'boolean') { setSkipPref('nextEpisode', s.skipNext); any = true; }
  if (typeof s.skipFiller === 'boolean') { setSkipPref('filler', s.skipFiller); any = true; }
  if (typeof s.lateNight === 'boolean') { setSkipPref('lateNight', s.lateNight); any = true; }
  // Sans valeur pour ce profil : désactivé (jamais le choix d'un autre profil).
  if (typeof s.hideSpoilers === 'boolean') { setHideSpoilers(s.hideSpoilers); any = true; } else setHideSpoilers(false);
  // Scènes sensibles : idem, sans valeur pour ce profil rien n'est flouté.
  if (typeof s.sensitive === 'string') { setSensitiveRaw(s.sensitive); any = true; } else setSensitiveRaw('');
  // Sans valeur pour ce profil, on repasse au défaut : le réglage d'un autre profil ne doit pas rester sur l'appareil.
  if (typeof s.trailerAutoplay === 'boolean') { setTrailerAutoplay(s.trailerAutoplay); any = true; } else clearTrailerAutoplay();
  if (s.langPrefs && typeof s.langPrefs === 'object' && !Array.isArray(s.langPrefs)) {
    try { globalThis.localStorage?.setItem(LANG_PREFS_KEY, JSON.stringify(normalizeLangPrefs(s.langPrefs))); any = true; } catch { /* valable pour la session seulement */ }
  }
  // Sans valeur pour ce profil, le défaut s'applique (activé pour un enfant), jamais le choix d'un autre profil.
  if (typeof s.langDubOnly === 'boolean') setLangPrefs({ dubOnly: s.langDubOnly });
  else clearDubOnly();
  // Sans badges pour ce profil : aucun (jamais ceux d'un autre profil).
  writeBadges(parseBadges(s.badges));
  try {
    // Profil sans copie au compte : aucune copie d'un autre profil ne reste sur l'appareil.
    if (s.langMemory && typeof s.langMemory === 'object') {
      globalThis.localStorage?.setItem(MEMORY_SYNC_KEY, JSON.stringify(s.langMemory));
      globalThis.localStorage?.setItem(MEMORY_SYNC_PENDING_KEY, '1');
      any = true;
    } else globalThis.localStorage?.removeItem(MEMORY_SYNC_KEY);
  } catch { /* stockage indisponible */ }
  return any;
}
