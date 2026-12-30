import { getSensitiveRaw, setSensitiveRaw } from './prefs';

export const SENSITIVE_CATEGORIES = ['nudity', 'suggestive', 'blood', 'monster'] as const;
export type SensitiveCategory = (typeof SENSITIVE_CATEGORIES)[number];
type SensitiveMode = 'blur' | 'hide';
export interface SensitivePrefs { categories: SensitiveCategory[]; mode: SensitiveMode }

export function normalizeSensitive(v: unknown): SensitivePrefs {
  const o = v && typeof v === 'object' ? (v as { categories?: unknown; mode?: unknown }) : {};
  const cats = Array.isArray(o.categories) ? o.categories : [];
  return {
    categories: SENSITIVE_CATEGORIES.filter((c) => cats.includes(c)),
    mode: o.mode === 'hide' ? 'hide' : 'blur',
  };
}

export function getSensitive(): SensitivePrefs {
  try { return normalizeSensitive(JSON.parse(getSensitiveRaw() || '{}')); } catch { return normalizeSensitive(null); }
}

export const setSensitive = (p: SensitivePrefs): void => setSensitiveRaw(JSON.stringify(normalizeSensitive(p)));
