/** Thèmes : même format de stockage que l'application précédente (`laststream.theme` = JSON {id, accent}). */
import { t } from '../i18n';
import { DEFAULT_PALETTE_ID, MAX_CUSTOM_PALETTES, PALETTES, paletteTokens, sanitizePalette, type PaletteDef } from './palettes';

const THEME_STORAGE_KEY = 'laststream.theme';
const DEFAULT_THEME_ID = 'laststream';
export const CUSTOM_THEME_ID = 'custom';
const HEX = /^#[0-9a-f]{6}$/i;

export interface ThemePreset {
  id: string;
  label: string;
  accent: string;
}

export const PRESETS: readonly [ThemePreset, ...ThemePreset[]] = [
  { id: 'laststream', label: t('Du thème'), accent: '#FF5A36' },
  { id: 'stremio', label: t('Violet'), accent: '#7B5BF5' },
  { id: 'teal', label: t('Teal'), accent: '#19C3A6' },
  { id: 'amber', label: t('Amber'), accent: '#F5B700' },
];

export interface Theme {
  id: string;
  accent: string;
}

export const isHexColor = (v: unknown): v is string => typeof v === 'string' && HEX.test(v);

export { contrastRatio, onAccent } from './palettes';

export function resolveTheme(id: unknown, accent: unknown): Theme {
  if (id === CUSTOM_THEME_ID && isHexColor(accent)) return { id: CUSTOM_THEME_ID, accent: accent.toLowerCase() };
  const preset = PRESETS.find((p) => p.id === id) ?? PRESETS[0];
  return { id: preset.id, accent: preset.accent };
}

export function readTheme(): Theme {
  try {
    const raw = globalThis.localStorage?.getItem(THEME_STORAGE_KEY);
    if (!raw) return resolveTheme(DEFAULT_THEME_ID, null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = raw; // ancienne forme : identifiant seul
    }
    if (typeof parsed === 'string') return resolveTheme(parsed, null);
    const rec = (parsed ?? {}) as { id?: unknown; accent?: unknown };
    return resolveTheme(rec.id, rec.accent);
  } catch {
    return resolveTheme(DEFAULT_THEME_ID, null);
  }
}

export function saveTheme(theme: Theme): void {
  try {
    globalThis.localStorage?.setItem(THEME_STORAGE_KEY, JSON.stringify({ id: theme.id, accent: theme.accent }));
  } catch {
    // Stockage indisponible.
  }
}

// ---------- Ambiance (thème complet), par profil comme l'accent ----------
const PALETTE_STORAGE_KEY = 'laststream.palette';
const CUSTOM_STORAGE_KEY = 'laststream.palettes.custom';

/** Ambiances créées ou importées par le profil (au plus 8), relues et revalidées à chaque lecture. */
export function readCustomPalettes(): PaletteDef[] {
  try {
    const list: unknown = JSON.parse(globalThis.localStorage?.getItem(CUSTOM_STORAGE_KEY) ?? '[]');
    if (!Array.isArray(list)) return [];
    return list.map(sanitizePalette).filter((p): p is PaletteDef => p !== null).slice(0, MAX_CUSTOM_PALETTES);
  } catch {
    return [];
  }
}

export function saveCustomPalettes(list: readonly unknown[]): void {
  const clean = list.map(sanitizePalette).filter((p): p is PaletteDef => p !== null).slice(0, MAX_CUSTOM_PALETTES);
  try {
    globalThis.localStorage?.setItem(CUSTOM_STORAGE_KEY, JSON.stringify(clean.map(({ name, colors, fontTitle, credit }) => ({ name, colors, fontTitle, credit }))));
  } catch {
    // Stockage indisponible.
  }
}

/** Ajoute ou remplace (même nom) une ambiance personnelle ; la plus récente en premier. */
export function upsertCustomPalette(p: PaletteDef): void {
  saveCustomPalettes([p, ...readCustomPalettes().filter((x) => x.id !== p.id)]);
}

export function removeCustomPalette(id: string): void {
  saveCustomPalettes(readCustomPalettes().filter((x) => x.id !== id));
}

/** Ambiance par identifiant, intégrées puis personnelles ; inconnue : Laststream. */
export function findPalette(id: unknown): PaletteDef {
  return PALETTES.find((p) => p.id === id) ?? readCustomPalettes().find((p) => p.id === id) ?? PALETTES[0];
}

export function readPalette(): PaletteDef {
  try {
    return findPalette(globalThis.localStorage?.getItem(PALETTE_STORAGE_KEY) ?? DEFAULT_PALETTE_ID);
  } catch {
    return PALETTES[0];
  }
}

export function savePalette(id: string): void {
  try {
    globalThis.localStorage?.setItem(PALETTE_STORAGE_KEY, findPalette(id).id);
  } catch {
    // Stockage indisponible.
  }
}

/** Accent réellement affiché : celui de l'ambiance pour « Du thème », sinon le choix de l'utilisateur. */
export const effectiveAccent = (theme: Theme, palette: PaletteDef): string =>
  theme.id === DEFAULT_THEME_ID ? palette.colors.accent : theme.accent.toLowerCase();

const STYLE_ID = 'ls-theme';
const loadedFonts = new Set<string>();

/** Police de titre d'une ambiance : feuille Google Fonts chargée une fois, à la demande. */
function loadFont(family: string): void {
  if (loadedFonts.has(family) || typeof document === 'undefined') return;
  loadedFonts.add(family);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'https://fonts.googleapis.com/css2?family=' + encodeURIComponent(family).replace(/%20/g, '+') + ':wght@600;700&display=swap';
  document.head.appendChild(link);
}

/**
 * Applique ambiance et accent. Les jetons vont dans une feuille <style id="ls-theme"> (et non en style en ligne) :
 * la teinte du film (ui/tint.js) pose --bg en ligne par-dessus et la retire sans effacer l'ambiance.
 * Ambiance et accent par défaut : rien n'est posé, la feuille de style fait foi.
 */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement, palette: PaletteDef = readPalette()): void {
  const doc = root.ownerDocument;
  let el = doc.getElementById(STYLE_ID);
  const isDefault = palette.id === DEFAULT_PALETTE_ID && theme.id === DEFAULT_THEME_ID;
  root.dataset.themeBase = palette.base;
  if (isDefault) {
    el?.remove();
    delete root.dataset.theme;
    return;
  }
  const tokens = paletteTokens(palette, effectiveAccent(theme, palette));
  if (palette.fontTitle) {
    loadFont(palette.fontTitle);
    tokens['--ff-title'] = "'" + palette.fontTitle + "', system-ui, -apple-system, 'Segoe UI', sans-serif";
  }
  const css = ':root{color-scheme:' + palette.base + ';' + Object.entries(tokens).map(([k, v]) => k + ':' + v).join(';') + '}';
  if (!el) {
    el = doc.createElement('style');
    el.id = STYLE_ID;
    doc.head.appendChild(el);
  }
  if (el.textContent !== css) el.textContent = css;
  root.dataset.theme = palette.id;
}
