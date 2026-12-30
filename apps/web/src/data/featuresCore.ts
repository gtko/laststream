export const FEATURE_GROUPS = ['film', 'ensemble', 'trouver', 'perso'] as const;
export type FeatureGroup = (typeof FEATURE_GROUPS)[number];

export const FEATURES = {
  film: ['qui-ecran', 'demander-ia', 'dialogues', 'karaoke', 'precedemment', 'passer-intro', 'mode-nuit', 'image', 'clip', 'telecommande'],
  ensemble: ['watch-party', 'forum', 'famille'],
  trouver: ['ce-soir', 'recherche-ia', 'scenes', 'plus-tard', 'vf', 'calendrier'],
  perso: ['retro', 'gout', 'mots', 'themes', 'accueil', 'floutage', 'zero-spoiler', 'mediatheque', 'telechargements', 'trakt'],
} as const satisfies Record<FeatureGroup, readonly string[]>;

export type FeatureId = (typeof FEATURES)[FeatureGroup][number];

export const FEATURE_IDS: readonly FeatureId[] = FEATURE_GROUPS.flatMap((g) => FEATURES[g]);

const KNOWN: ReadonlySet<string> = new Set(FEATURE_IDS);
export const isFeatureId = (v: unknown): v is FeatureId => typeof v === 'string' && KNOWN.has(v);

export type Badges = Partial<Record<FeatureId, string>>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export function parseBadges(raw: unknown): Badges {
  let v: unknown = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Badges = {};
  for (const [k, d] of Object.entries(v as Record<string, unknown>)) {
    if (isFeatureId(k) && typeof d === 'string' && DAY.test(d)) out[k] = d;
  }
  return out;
}

export function unlock(b: Badges, id: FeatureId, day: string): Badges | null {
  if (b[id]) return null;
  return { ...b, [id]: day };
}

export function mergeBadges(a: Badges, b: Badges): Badges {
  const out: Badges = { ...a };
  for (const id of FEATURE_IDS) {
    const d = b[id];
    const cur = out[id];
    if (d && (!cur || d < cur)) out[id] = d;
  }
  return out;
}

export function progressOf(b: Badges, ids: readonly FeatureId[]): { done: number; total: number; pct: number } {
  const done = ids.filter((id) => !!b[id]).length;
  const total = ids.length;
  return { done, total, pct: total ? Math.round((done / total) * 100) : 0 };
}

const ROUTE_FEATURES: Readonly<Record<string, FeatureId>> = {
  pick: 'ce-soir',
  scenes: 'scenes',
  calendar: 'calendrier',
  retro: 'retro',
  taste: 'gout',
  words: 'mots',
  homeedit: 'accueil',
  forum: 'forum',
  party: 'watch-party',
  partyjoin: 'watch-party',
};

export const routeFeature = (kind: string): FeatureId | null => (Object.hasOwn(ROUTE_FEATURES, kind) ? (ROUTE_FEATURES[kind] as FeatureId) : null);

export function recentBadges(b: Badges, limit: number): FeatureId[] {
  return FEATURE_IDS.filter((id) => !!b[id])
    .map((id, i) => ({ id, d: b[id] as string, i }))
    .sort((x, y) => (x.d === y.d ? x.i - y.i : x.d < y.d ? 1 : -1))
    .slice(0, Math.max(0, limit))
    .map((x) => x.id);
}

export function suggestFeatures(b: Badges, ids: readonly FeatureId[], n: number, dayIndex: number): FeatureId[] {
  const todo = ids.filter((id) => !b[id]);
  const count = Math.min(Math.max(0, Math.floor(n)), todo.length);
  if (!count) return [];
  const len = todo.length;
  const start = (((Math.floor(dayIndex) * count) % len) + len) % len;
  return Array.from({ length: count }, (_, i) => todo[(start + i) % len] as FeatureId);
}
