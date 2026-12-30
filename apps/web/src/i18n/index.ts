import { LOCALES, SOURCE_LOCALE, localeInfo, matchLocale, type LocaleInfo } from './locales';

export { LOCALES, SOURCE_LOCALE, localeInfo };
export type { LocaleInfo };

export type Params = Record<string, string | number | null | undefined>;
type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>>;
type Catalog = Record<string, string | PluralForms>;

const UI_LANG_KEY = 'laststream.uilang';
export const CTX_SEP = '\u0004';
export const PLURAL_SEP = '\u0005';

const LOADERS = import.meta.glob<{ default: Catalog }>('./locales/*.json');
const loaderFor = (code: string) => LOADERS['./locales/' + code + '.json'];

let current = SOURCE_LOCALE;
let catalogs: Catalog[] = [];
let plural: Intl.PluralRules | null = null;

export function availableLocales(): LocaleInfo[] {
  return LOCALES.filter((l) => l.code === SOURCE_LOCALE || (l.base === SOURCE_LOCALE) || loaderFor(l.code) || (l.base && loaderFor(l.base)));
}

export const getLocale = (): string => current;

export const intlLocale = (): string => current;

export const isRtl = (): boolean => !!localeInfo(current)?.rtl;

export function getLocaleSetting(): string {
  try { return localStorage.getItem(UI_LANG_KEY) || ''; } catch { return ''; }
}

export function setLocaleSetting(code: string): void {
  try {
    if (code && localeInfo(code)) localStorage.setItem(UI_LANG_KEY, localeInfo(code)!.code);
    else localStorage.removeItem(UI_LANG_KEY);
  } catch {}
}

export function resolveLocale(setting: string, prefs: readonly string[]): string {
  const allowed = new Set(availableLocales().map((l) => l.code));
  const chosen = matchLocale(setting, allowed);
  if (chosen) return chosen;
  for (const p of prefs) {
    const m = matchLocale(p, allowed);
    if (m) return m;
  }
  return allowed.has('en') ? 'en' : SOURCE_LOCALE;
}

const browserPrefs = (): string[] => {
  if (typeof navigator === 'undefined') return [];
  const list = Array.isArray(navigator.languages) && navigator.languages.length ? navigator.languages : [navigator.language];
  return list.filter(Boolean) as string[];
};

const urlLocale = (): string => {
  try { return new URLSearchParams(location.search).get('lang') || ''; } catch { return ''; }
};

export function useLocale(code: string, list: Catalog[] = []): void {
  current = localeInfo(code)?.code ?? SOURCE_LOCALE;
  catalogs = list;
  try { plural = new Intl.PluralRules(current); } catch { plural = null; }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = current;
    document.documentElement.dir = isRtl() ? 'rtl' : 'ltr';
  }
}

export async function initI18n(): Promise<string> {
  const code = resolveLocale(urlLocale() || getLocaleSetting(), browserPrefs());
  const chain: string[] = [];
  for (let c: string | undefined = code; c && c !== SOURCE_LOCALE; c = localeInfo(c)?.base) chain.push(c);
  const list = await Promise.all(chain.map(async (c) => {
    const load = loaderFor(c);
    if (!load) return null;
    try { return (await load()).default; } catch { return null; }
  }));
  useLocale(code, list.filter((x): x is Catalog => !!x));
  return current;
}

function lookup(key: string): string | PluralForms | undefined {
  for (const cat of catalogs) {
    const v = cat[key];
    if (v !== undefined && v !== '') return v;
  }
  return undefined;
}

const fill = (text: string, params?: Params | null): string => {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (Object.prototype.hasOwnProperty.call(params, k) ? String(params[k]) : m));
};

export const N_ = <T extends string>(src: T): T => src;

export function t(src: string, params?: Params | null): string {
  const v = catalogs.length ? lookup(src) : undefined;
  return fill(typeof v === 'string' ? v : src, params);
}

export function tc(ctx: string, src: string, params?: Params | null): string {
  const v = catalogs.length ? lookup(ctx + CTX_SEP + src) : undefined;
  return fill(typeof v === 'string' ? v : src, params);
}

function fmtNum(n: number, opts?: Intl.NumberFormatOptions): string {
  try { return n.toLocaleString(current, opts); } catch { return String(n); }
}

export function tn(n: number, one: string, other: string, params?: Params | null): string {
  const all = { n: fmtNum(n), ...params };
  const v = catalogs.length ? lookup(one + PLURAL_SEP + other) : undefined;
  if (v && typeof v === 'object') {
    const cat = plural ? plural.select(n) : 'other';
    const form = v[cat] ?? v.other;
    if (form) return fill(form, all);
  }
  return fill(Math.abs(n) < 2 ? one : other, all);
}
