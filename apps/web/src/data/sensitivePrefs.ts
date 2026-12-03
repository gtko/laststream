/* Scènes sensibles (LAST-1736) : réglage du profil, floutées sur l'appareil pendant la lecture. Désactivé par défaut.
 * Module à part (chargé avec le lecteur et les réglages) : rien au démarrage de l'app, la synchro ne copie que le JSON brut. */
import { getSensitiveRaw, setSensitiveRaw } from './prefs';

export const SENSITIVE_CATEGORIES = ['nudity', 'suggestive', 'blood', 'monster'] as const;
export type SensitiveCategory = (typeof SENSITIVE_CATEGORIES)[number];
/** `blur` : image floutée ; `hide` : écran noir. */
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
