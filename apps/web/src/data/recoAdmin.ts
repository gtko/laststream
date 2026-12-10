/* Fonctions pures du suivi de l'algorithme de recommandation (console d'administration) : libellés des traits de goût,
 * libellés des signaux, taux de l'entonnoir (affichage → fiche → lecture → fin) et série par jour. */
import { t as tr } from '../i18n';
import type { RecoOverview } from './adminApi';

/** Libellés des types de signaux. */
export const KIND_LABEL: Record<string, string> = {
  impression: tr('Affiche vue'),
  open: tr('Fiche ouverte'),
  trailer: tr('Aperçu au survol'),
  play: tr('Lecture lancée'),
  stop: tr('Lecture arrêtée'),
  finish: tr('Fini'),
  rewatch: tr('Revu'),
  list: tr('Ajouté à Ma liste'),
  later: tr('À regarder plus tard'),
  like: tr('Bonne note'),
  dislike: tr('Mauvaise note'),
  hide: tr('Ne plus proposer'),
  swipe_yes: tr('Gardé (swipe)'),
  swipe_no: tr('Passé (swipe)'),
  search: tr('Clic depuis la recherche'),
};

const MOMENT: Record<string, string> = { morning: tr('le matin'), afternoon: tr('l’après-midi'), evening: tr('le soir'), night: tr('la nuit') };
const DEVICE: Record<string, string> = { tv: tr('sur la TV'), mobile: tr('sur mobile'), desktop: tr('sur ordinateur') };
const TYPE: Record<string, string> = { movie: tr('Films'), tv: tr('Séries') };

function displayName(type: 'language' | 'region', code: string): string {
  try {
    return new Intl.DisplayNames([document.documentElement.lang || 'fr'], { type }).of(code) || code;
  } catch {
    return code;
  }
}

/** Contexte appris avec le type de titre (`evening|tv` → « Séries le soir »). */
function contextLabel(raw: string): string {
  const [ctx = '', type = ''] = raw.split('|');
  return (TYPE[type] || type) + ' ' + (MOMENT[ctx] || DEVICE[ctx] || ctx);
}

/** Libellé par famille de trait (`raw` : la partie après « : »). */
const FAMILY_LABEL: Record<string, (raw: string, genres: Readonly<Record<number, string>>) => string> = {
  g: (raw, genres) => genres[Number(raw)] || tr('Genre {raw}', { raw }),
  l: (raw) => tr('Langue : {name}', { name: displayName('language', raw) }),
  c: (raw) => tr('Pays : {name}', { name: displayName('region', raw) }),
  d: (raw) => tr('Années {raw}', { raw }),
  t: (raw) => TYPE[raw] || raw,
  p: (raw) => tr('Personne n° {raw}', { raw }),
  k: (raw) => tr('Mot-clé n° {raw}', { raw }),
  x: contextLabel,
};

/** Libellé lisible d'un trait (`g:28` → « Action », `x:evening|tv` → « Séries le soir »). `genres` : noms des genres TMDB. */
export function featureLabel(key: string, genres: Readonly<Record<number, string>>): string {
  const [family = '', raw = ''] = key.split(/:(.*)/s);
  const label = FAMILY_LABEL[family];
  return label ? label(raw, genres) : key;
}

/** Taux de l'entonnoir sur 7 jours (null quand le dénominateur est nul). */
export interface RecoRates {
  openRate: number | null;
  playRate: number | null;
  finishRate: number | null;
  abandonRate: number | null;
  hideRate: number | null;
  /** Lectures par affichage, titres de l'exploration contre le reste. */
  explorePlay: number | null;
  exploitPlay: number | null;
}

const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null);

export function recoRates(o: RecoOverview): RecoRates {
  const k = (name: string) => o.kinds7d[name] || 0;
  const arm = (explore: boolean) => o.arms.find((a) => a.explore === explore);
  const exploreArm = arm(true);
  const exploitArm = arm(false);
  return {
    openRate: ratio(k('open') + k('search'), k('impression')),
    playRate: ratio(k('play') + k('rewatch'), k('impression')),
    finishRate: ratio(k('finish'), k('play') + k('rewatch')),
    abandonRate: ratio(o.stops.abandons, o.stops.total),
    hideRate: ratio(k('hide'), k('impression')),
    explorePlay: exploreArm ? ratio(exploreArm.plays, exploreArm.impressions) : null,
    exploitPlay: exploitArm ? ratio(exploitArm.plays, exploitArm.impressions) : null,
  };
}

/** Jours (AAAA-MM-JJ) des `days` derniers jours jusqu'à `today` inclus. */
export function lastDays(today: string, days: number): string[] {
  const base = Date.parse(today + 'T00:00:00Z');
  return Array.from({ length: days }, (_, i) => new Date(base - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10));
}

/** Nombre de signaux par jour pour un ou plusieurs types (0 les jours sans signal). */
export function dailySeries(byDay: RecoOverview['byDay'], days: readonly string[], kinds: readonly string[]): number[] {
  return days.map((day) => byDay.filter((r) => r.day === day && kinds.includes(r.kind)).reduce((sum, r) => sum + r.n, 0));
}

/** Entrées d'un comptage, de la plus grande à la plus petite. */
export const sortedCounts = (counts: Readonly<Record<string, number>>): [string, number][] =>
  Object.entries(counts).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
