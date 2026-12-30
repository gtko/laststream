import { contrastRatio, mix } from './palettes';

export interface FoundColor {
  hex: string;
  name: string;
  count: number;
}

export interface PaletteGuess {
  colors: { bg: string; surface: string; text: string; accent: string };
  found: number;
  source: 'css' | 'kodi';
}

const toHex = (r: number, g: number, b: number): string =>
  '#' + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');

export function parseCssColor(raw: string): string | null {
  const v = raw.trim().toLowerCase();
  let m = /^#([0-9a-f]{3,4})$/.exec(v);
  if (m) return '#' + m[1]!.slice(0, 3).split('').map((c) => c + c).join('');
  m = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/.exec(v);
  if (m) return '#' + m[1];
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(v);
  if (m) return toHex(Number(m[1]), Number(m[2]), Number(m[3]));
  return null;
}

const COLOR_IN_CSS = /#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/gi;

export function colorsFromCss(css: string): FoundColor[] {
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const byKey = new Map<string, FoundColor>();
  const add = (hex: string, name: string) => {
    const key = hex + '|' + name;
    const cur = byKey.get(key);
    if (cur) cur.count += 1;
    else byKey.set(key, { hex, name, count: 1 });
  };
  for (const [, chunk] of code.matchAll(/([^{};]*)[;}]/g)) {
    const decl = /^\s*(--[\w-]+|[\w-]+)\s*:([\s\S]*)$/.exec(chunk ?? '');
    if (!decl) continue;
    const name = decl[1]!.startsWith('--') ? decl[1]!.toLowerCase() : '';
    for (const raw of decl[2]!.match(COLOR_IN_CSS) ?? []) {
      const hex = parseCssColor(raw);
      if (hex) add(hex, name);
    }
  }
  return [...byKey.values()];
}

export function colorsFromKodi(xml: string): FoundColor[] {
  const out: FoundColor[] = [];
  for (const [, name, value] of xml.matchAll(/<color\s+name\s*=\s*"([^"]{1,60})"\s*>\s*([0-9a-fA-F]{8}|[0-9a-fA-F]{6})\s*<\/color>/g)) {
    const v = value!.length === 8 ? value!.slice(2) : value!;
    out.push({ hex: '#' + v.toLowerCase(), name: name!.toLowerCase(), count: 1 });
  }
  return out;
}

const ROLE_HINTS: Record<keyof PaletteGuess['colors'], RegExp> = {
  accent: /accent|primary|theme-?colou?r|highlight|focus|selected|button|link|brand/,
  bg: /(^|[-_])(bg|background|backdrop)([-_]|$)|background|body|page/,
  surface: /card|surface|panel|dialog|header|drawer|secondary|list|menu|popup/,
  text: /text|font|foreground|(^|[-_])fg([-_]|$)|label|white/,
};

const lum = (hex: string): number => contrastRatio(hex, '#000000');
const sat = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  return Math.max(r, g, b) - Math.min(r, g, b);
};

function byName(colors: FoundColor[], role: keyof PaletteGuess['colors']): string | null {
  const hit = colors.filter((c) => c.name && ROLE_HINTS[role].test(c.name)).sort((a, b) => b.count - a.count);
  return hit[0]?.hex ?? null;
}

function guessPalette(colors: FoundColor[], source: PaletteGuess['source']): PaletteGuess | null {
  const distinct = new Map<string, number>();
  for (const c of colors) distinct.set(c.hex, (distinct.get(c.hex) ?? 0) + c.count);
  if (distinct.size < 2) return null;
  const all = [...distinct.entries()].sort((a, b) => b[1] - a[1]).map(([hex]) => hex);
  const frequent = all.slice(0, 12);
  const bg = byName(colors, 'bg') ?? [...frequent].sort((a, b) => lum(a) - lum(b))[0]!;
  const text = byName(colors, 'text') ?? [...all].sort((a, b) => contrastRatio(b, bg) - contrastRatio(a, bg))[0]!;
  const accent = byName(colors, 'accent') ??
    [...all].filter((h) => h !== bg && h !== text).sort((a, b) => sat(b) - sat(a))[0] ?? mix(bg, text, 0.6);
  const near = all.filter((h) => ![bg, text, accent].includes(h) && contrastRatio(h, bg) < 1.6);
  const surface = byName(colors, 'surface') ?? near[0] ?? mix(bg, text, 0.07);
  return { colors: { bg, surface, text, accent }, found: distinct.size, source };
}

export function guessFromFile(text: string): PaletteGuess | null {
  if (/<colors?\b/i.test(text) && /<color\s+name=/i.test(text)) return guessPalette(colorsFromKodi(text), 'kodi');
  return guessPalette(colorsFromCss(text), 'css');
}
