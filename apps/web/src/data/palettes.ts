/**
 * Ambiances (thèmes complets) : fond, surfaces, textes et accent de toute l'application.
 * Format `laststream-theme/1` : 4 couleurs suffisent (fond, surface, texte, accent), le reste se déduit ; les jetons
 * produits sont ceux de styles/styles.css (:root). Les palettes libres gardent leur nom et leur licence (MIT), affichés
 * dans Réglages > Apparence. Aucune ne reprend de nom, logo ou image d'un autre media center.
 */

const THEME_FORMAT = 'laststream-theme/1';

export interface PaletteDef {
  id: string;
  name: string;
  /** « maison » : faite pour Laststream ; « perso » : créée ou importée par l'utilisateur ; sinon licence d'origine. */
  origin: 'maison' | 'MIT' | 'perso';
  /** Auteur et adresse de la palette d'origine (crédit affiché). */
  credit?: string;
  base: 'dark' | 'light';
  colors: { bg: string; surface: string; text: string; accent: string; line?: string; muted?: string; dim?: string };
  /** Police des titres (Google Fonts, licence OFL). Absente : celle de l'application (Host Grotesk). */
  fontTitle?: string;
}

export const DEFAULT_PALETTE_ID = 'laststream';

export const PALETTES: readonly [PaletteDef, ...PaletteDef[]] = [
  { id: 'laststream', name: 'Laststream', origin: 'maison', base: 'dark',
    colors: { bg: '#0b0b0c', surface: '#161617', text: '#f3f1ec', accent: '#ff5a36', line: '#252528', muted: '#c6c3bb', dim: '#a09d95' } },
  { id: 'salle', name: 'Salle', origin: 'maison', base: 'dark', fontTitle: 'Fraunces',
    colors: { bg: '#110d09', surface: '#1d1711', text: '#f5ede2', accent: '#f0a830', muted: '#cfc2b0', dim: '#ac9d8a' } },
  { id: 'regie', name: 'Régie', origin: 'maison', base: 'dark', fontTitle: 'Space Grotesk',
    colors: { bg: '#0e1113', surface: '#171c1f', text: '#e8eef0', accent: '#3ddc84', muted: '#bfcacf', dim: '#95a3a9' } },
  { id: 'affiche', name: 'Affiche', origin: 'maison', base: 'light',
    colors: { bg: '#f6f0e6', surface: '#fffaf2', text: '#1d1a16', accent: '#c8291b', line: '#e4d9c7', muted: '#4f483f', dim: '#6b6258' } },
  { id: 'contraste', name: 'Contraste élevé', origin: 'maison', base: 'dark',
    colors: { bg: '#000000', surface: '#111111', text: '#ffffff', accent: '#ffe14d', line: '#5c5c5c', muted: '#ececec', dim: '#d6d6d6' } },
  { id: 'catppuccin-mocha', name: 'Catppuccin Mocha', origin: 'MIT', credit: 'Catppuccin · github.com/catppuccin/catppuccin', base: 'dark',
    colors: { bg: '#1e1e2e', surface: '#313244', text: '#cdd6f4', accent: '#cba6f7', line: '#45475a', muted: '#bac2de', dim: '#a6adc8' } },
  { id: 'catppuccin-latte', name: 'Catppuccin Latte', origin: 'MIT', credit: 'Catppuccin · github.com/catppuccin/catppuccin', base: 'light',
    colors: { bg: '#eff1f5', surface: '#e6e9ef', text: '#4c4f69', accent: '#8839ef', line: '#ccd0da', muted: '#4c4f69', dim: '#5c5f77' } },
  { id: 'dracula', name: 'Dracula', origin: 'MIT', credit: 'Dracula Theme · draculatheme.com', base: 'dark',
    colors: { bg: '#282a36', surface: '#343746', text: '#f8f8f2', accent: '#bd93f9', line: '#44475a', muted: '#d6d8e5', dim: '#b2b6cc' } },
  { id: 'nord', name: 'Nord', origin: 'MIT', credit: 'Nord · nordtheme.com', base: 'dark',
    colors: { bg: '#2e3440', surface: '#3b4252', text: '#eceff4', accent: '#88c0d0', line: '#4c566a', muted: '#e5e9f0', dim: '#d8dee9' } },
  { id: 'rose-pine', name: 'Rosé Pine', origin: 'MIT', credit: 'Rosé Pine · rosepinetheme.com', base: 'dark',
    colors: { bg: '#191724', surface: '#1f1d2e', text: '#e0def4', accent: '#ebbcba', line: '#26233a', muted: '#c4c1dc', dim: '#908caa' } },
  { id: 'rose-pine-dawn', name: 'Rosé Pine Dawn', origin: 'MIT', credit: 'Rosé Pine · rosepinetheme.com', base: 'light',
    colors: { bg: '#faf4ed', surface: '#fffaf3', text: '#575279', accent: '#286983', line: '#dfdad9', muted: '#575279', dim: '#6e6a86' } },
  { id: 'gruvbox', name: 'Gruvbox', origin: 'MIT', credit: 'Gruvbox · github.com/morhetz/gruvbox', base: 'dark',
    colors: { bg: '#282828', surface: '#3c3836', text: '#ebdbb2', accent: '#fe8019', line: '#504945', muted: '#d5c4a1', dim: '#bdae93' } },
];

export const paletteById = (id: unknown): PaletteDef =>
  PALETTES.find((p) => p.id === id) ?? PALETTES[0];

// ---------- Calculs de couleur ----------

type Rgb = [number, number, number];
const rgbOf = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const hexOf = (c: Rgb): string => '#' + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');

/** Mélange linéaire de deux couleurs #rrggbb (t = 0 : a, t = 1 : b). */
export function mix(a: string, b: string, t: number): string {
  const x = rgbOf(a);
  const y = rgbOf(b);
  return hexOf([0, 1, 2].map((i) => x[i]! + (y[i]! - x[i]!) * t) as Rgb);
}

function luminance(hex: string): number {
  const [r, g, b] = rgbOf(hex).map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Rapport de contraste WCAG entre deux couleurs #RRGGBB (1 à 21). */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Rapproche `fg` de `toward` jusqu'à atteindre `min` de contraste sur `bg` (au pire : `toward`). */
export function ensureContrast(fg: string, bg: string, min: number, toward: string): string {
  let c = fg.toLowerCase();
  for (let k = 1; k <= 20 && contrastRatio(c, bg) < min; k += 1) c = mix(fg, toward, k / 20);
  return c;
}

const rgbVar = (hex: string): string => rgbOf(hex).join(', ');

/** Couleurs d'état selon la base : plus sombres sur fond clair pour rester lisibles. */
const STATUS: Record<PaletteDef['base'], Record<string, string>> = {
  dark: { '--danger': '#ff8f80', '--danger-text': '#ffc2b8', '--danger-bg': 'rgba(255, 90, 54, 0.12)', '--success': '#4ade80', '--warning': '#fbbf24', '--error': '#e5484d' },
  light: { '--danger': '#b42318', '--danger-text': '#8a1c12', '--danger-bg': 'rgba(180, 35, 24, 0.1)', '--success': '#15803d', '--warning': '#a15c07', '--error': '#c4262d' },
};

/** Ce qui change entre base claire et sombre : extrême de contraste, survol, encre des voiles, texte le plus fort. */
function baseTokens(p: PaletteDef, accent: string, strong: string): Record<string, string> {
  const { bg, text } = p.colors;
  if (p.base === 'light') {
    return { '--text-hi': mix(strong, '#000000', 0.4), '--accent-hover': mix(accent, '#000000', 0.12), '--on-accent': onAccent(accent, '#14110d'), '--ink-rgb': rgbVar(text) };
  }
  return { '--text-hi': '#ffffff', '--accent-hover': mix(accent, '#ffffff', 0.11), '--on-accent': onAccent(accent, bg), '--ink-rgb': '255, 255, 255' };
}

/** Jetons CSS d'une ambiance (avec l'accent donné), contrastes AA garantis pour les textes. */
export function paletteTokens(p: PaletteDef, accent: string = p.colors.accent): Record<string, string> {
  const { bg, surface, text } = p.colors;
  const light = p.base === 'light';
  const line = p.colors.line ?? mix(surface, text, 0.08);
  const strong = ensureContrast(text, bg, 7, light ? '#000000' : '#ffffff');
  return {
    '--bg': bg,
    '--surface': surface,
    '--surface-2': mix(surface, accent, 0.04),
    '--surface-low': mix(bg, surface, 0.45),
    '--surface-3': mix(surface, accent, 0.16),
    '--raise': mix(surface, text, light ? 0.07 : 0.1),
    '--line': line,
    '--line-2': mix(line, text, 0.05),
    '--line-3': mix(line, text, 0.15),
    '--text': strong,
    '--soft': ensureContrast(mix(text, bg, 0.07), bg, 7, text),
    '--muted': ensureContrast(p.colors.muted ?? mix(text, bg, 0.2), bg, 4.5, text),
    '--dim': ensureContrast(p.colors.dim ?? mix(text, bg, 0.38), bg, 4.5, text),
    '--accent': accent,
    '--input-border': ensureContrast(mix(bg, text, 0.35), bg, 3, text),
    '--bg-rgb': rgbVar(bg),
    '--surface-rgb': rgbVar(surface),
    '--line-rgb': rgbVar(line),
    '--text-rgb': rgbVar(strong),
    '--accent-rgb': rgbVar(accent),
    ...baseTokens(p, accent, strong),
    ...STATUS[p.base],
  };
}

/** Texte sur l'accent : le fond sombre donné tant qu'il tient 4,5:1, sinon blanc. */
export function onAccent(accent: string, dark = '#0b0b0c'): string {
  return contrastRatio(accent, dark) >= 4.5 ? dark : '#ffffff';
}

// ---------- Ambiances personnelles : validation, fichier .lstheme et code de partage ----------

/** Polices de titre proposées (Google Fonts, licence OFL). Toute autre valeur est ignorée. */
export const TITLE_FONTS = ['Host Grotesk', 'Sora', 'Fraunces', 'Space Grotesk', 'Bricolage Grotesque', 'Outfit', 'DM Serif Display'] as const;

const HEX6 = /^#[0-9a-f]{6}$/i;
const CODE_PREFIX = 'lstheme1.';
export const MAX_CUSTOM_PALETTES = 8;

/** Base claire si le fond est clair (luminance relative au-dessus de 0,4). */
const baseOf = (bg: string): PaletteDef['base'] => (luminance(bg) > 0.4 ? 'light' : 'dark');

/** Identifiant d'une ambiance personnelle, stable pour un nom donné. */
function customId(name: string): string {
  const slug = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24);
  return 'perso-' + (slug || 'ambiance');
}

/**
 * Ambiance personnelle à partir de données non fiables (fichier, code, réglages du compte) : seules des couleurs
 * #rrggbb, un nom court et une police de la liste sont gardés. Rien d'autre (pas de CSS, pas d'adresse) n'est lu.
 */
export function sanitizePalette(raw: unknown): PaletteDef | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { name?: unknown; colors?: unknown; fontTitle?: unknown; credit?: unknown };
  const c = (r.colors ?? {}) as Record<string, unknown>;
  const pick = (k: string): string | undefined => (typeof c[k] === 'string' && HEX6.test(c[k] as string) ? (c[k] as string).toLowerCase() : undefined);
  const bg = pick('bg');
  const surface = pick('surface');
  const text = pick('text');
  const accent = pick('accent');
  if (!bg || !surface || !text || !accent) return null;
  const name = (typeof r.name === 'string' ? r.name : '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40) || 'Mon ambiance';
  const font = TITLE_FONTS.find((f) => f === r.fontTitle);
  const credit = typeof r.credit === 'string' ? r.credit.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 80) : '';
  return {
    id: customId(name), name, origin: 'perso', base: baseOf(bg), colors: { bg, surface, text, accent },
    ...(font ? { fontTitle: font } : {}), ...(credit ? { credit } : {}),
  };
}

/** Contenu d'un fichier .lstheme (JSON lisible). */
export function themeFile(p: PaletteDef): string {
  const { bg, surface, text, accent } = p.colors;
  return JSON.stringify({ format: THEME_FORMAT, name: p.name, colors: { bg, surface, text, accent }, ...(p.fontTitle ? { fontTitle: p.fontTitle } : {}) }, null, 2) + '\n';
}

/** Code de partage compact : « lstheme1. » + JSON en base64url. */
export function encodeTheme(p: PaletteDef): string {
  const bytes = new TextEncoder().encode(JSON.stringify(JSON.parse(themeFile(p))));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return CODE_PREFIX + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Lit un code de partage, un lien qui en contient un, ou le texte d'un fichier .lstheme. Invalide : null. */
export function decodeTheme(input: string): PaletteDef | null {
  const text = input.trim();
  try {
    if (text.startsWith('{')) {
      const obj = JSON.parse(text) as { format?: unknown };
      return obj.format === THEME_FORMAT ? sanitizePalette(obj) : null;
    }
    const m = /lstheme1\.([A-Za-z0-9_-]{8,4000})/.exec(text);
    if (!m) return null;
    const bin = atob(m[1]!.replace(/-/g, '+').replace(/_/g, '/'));
    const json = new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0)));
    const obj = JSON.parse(json) as { format?: unknown };
    return obj.format === THEME_FORMAT ? sanitizePalette(obj) : null;
  } catch {
    return null;
  }
}
