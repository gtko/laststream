/*
 * Accueil personnalisé, propre à chaque profil : ordre des rangées, rangées masquées et rangées ajoutées (collections,
 * studios, genres, phrase pour l'IA, collection faite à la main ou importée d'un autre service).
 *
 * Gardé sur l'appareil (`laststream.homelayout.<profil>`) et, en mode serveur, dans le réglage `homeLayout` du profil
 * (4 Ko au plus) : il suit le profil d'un appareil à l'autre. Une rangée de l'application absente de l'ordre enregistré
 * (nouvelle rangée sortie depuis) reprend sa place par défaut, après sa voisine d'origine.
 */
import { auth, isServerMode } from './auth';
import { decodeKey, encodeKey } from './listOrder';
import * as api from './userApi';
import { t as tr } from '../i18n';

/** Rangées de l'application, dans l'ordre par défaut de l'accueil. `slot` : identifiant de l'emplacement dans la page. */
export const BLOCKS = [
  { id: 'cont', slot: 'cont-slot', label: tr('Reprendre la lecture'), kind: tr('Tes lectures en cours') },
  { id: 'scenes', slot: 'scenes-slot', label: tr('Scènes cultes du jour'), kind: tr('Une réplique, une minute') },
  { id: 'pick', slot: 'pick-slot', label: tr('Pas d’idée pour ce soir ?'), kind: tr('Choisir pour moi') },
  { id: 'later', slot: 'later-slot', label: tr('À regarder plus tard'), kind: tr('Ta liste') },
  { id: 'chan', slot: 'chan-slot', label: tr('Tes chaînes'), kind: tr('YouTube et Twitch') },
  { id: 'social', slot: 'social-slot', label: tr('Tes amis regardent'), kind: tr('Ensemble') },
  { id: 'follow', slot: 'follow-slot', label: tr('Cette semaine dans tes suivis'), kind: tr('Calendrier') },
  { id: 'ai', slot: 'ai-slot', label: tr('Recommandé pour toi par l’IA'), kind: tr('Selon tes goûts') },
  { id: 'top', slot: 'top-slot', label: tr('Top 10 aujourd’hui'), kind: tr('Tendances') },
  { id: 'ed', slot: 'ed-slot', label: tr('Sélection de la semaine'), kind: tr('Renouvelée chaque semaine') },
  { id: 'feat', slot: 'feat-slot', label: tr('En vedette'), kind: tr('Collections du jour') },
  { id: 'wk', slot: 'wk-slot', label: tr('Sorties de la semaine'), kind: tr('Cinéma et numérique') },
  { id: 'up', slot: 'up-slot', label: tr('Prochainement'), kind: tr('Bientôt disponibles') },
  { id: 'live', slot: 'live-slot', label: tr('En direct maintenant'), kind: tr('Chaînes TV') },
  { id: 'tonight', slot: 'tonight-slot', label: tr('Ce soir à la TV'), kind: tr('Programme TV') },
  { id: 'shows', slot: 'shows-slot', label: tr('Émissions du moment'), kind: tr('Programme TV') },
  { id: 'reg', slot: 'reg-slot', label: tr('Plus de rangées à découvrir'), kind: tr('Populaires, genres, nouveautés…') },
  { id: 'svc', slot: 'svc-slot', label: tr('Services de streaming'), kind: tr('Collections') },
  { id: 'col', slot: 'col-slot', label: tr('Collections du moment'), kind: tr('Collections') },
  { id: 'lib', slot: 'lib-slot', label: tr('Ma bibliothèque'), kind: tr('Tes titres') },
] as const;

export type BlockId = (typeof BLOCKS)[number]['id'];
const BLOCK_IDS: readonly string[] = BLOCKS.map((b) => b.id);
export const isBlockId = (id: string): id is BlockId => BLOCK_IDS.includes(id);

/** D'où viennent les titres d'une rangée ajoutée. */
export type RowSource =
  | { k: 'disc'; t: 'movie' | 'tv'; p: Record<string, string> }
  | { k: 'folder'; id: string }
  | { k: 'ai'; q: string }
  | { k: 'list'; keys: string[] }
  | { k: 'url'; url: string };

export interface CustomRow {
  id: string;
  title: string;
  /** Sous-titre de l'éditeur (« Studio », « Collection », « Importée de Trakt »…). */
  sub: string;
  src: RowSource;
}

export interface HomeLayout {
  order: string[];
  hidden: string[];
  rows: CustomRow[];
}

/** Place d'une rangée ajoutée. */
export type Place = 'top' | 'after-cont' | 'bottom';

export const MAX_CUSTOM_ROWS = 12;
export const MAX_LIST_TITLES = 100;
const SETTING_KEY = 'homeLayout';
const SETTING_MAX_BYTES = 3500; // le serveur compte la chaîne JSON échappée (4096 octets)
const TEXT_MAX = 80;
const storageKey = (): string => 'laststream.homelayout.' + (auth.profile?.id ?? 'local');

export const defaultLayout = (): HomeLayout => ({ order: [...BLOCK_IDS], hidden: [], rows: [] });

// ---------- Validation ----------

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, TEXT_MAX) : '');
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

function params(v: unknown): Record<string, string> {
  if (!isRecord(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) if (/^[a-z_.]{1,40}$/.test(k) && typeof val === 'string' && val.length <= 400) out[k] = val;
  return out;
}

/** Source lue depuis le stockage, ou null si elle est illisible. Les clés de titres sont gardées sous leur forme longue. */
export function parseSource(v: unknown): RowSource | null {
  if (!isRecord(v)) return null;
  if (v.k === 'disc' && (v.t === 'movie' || v.t === 'tv')) return { k: 'disc', t: v.t, p: params(v.p) };
  if (v.k === 'folder' && typeof v.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v.id)) return { k: 'folder', id: v.id };
  if (v.k === 'ai' && text(v.q)) return { k: 'ai', q: text(v.q) };
  if (v.k === 'list') return { k: 'list', keys: strings(v.keys).map((c) => (c.includes(':') ? c : decodeKey(c))).filter(Boolean).slice(0, MAX_LIST_TITLES) };
  if (v.k === 'url' && typeof v.url === 'string' && /^https:\/\/[^\s]{4,300}$/.test(v.url)) return { k: 'url', url: v.url };
  return null;
}

function parseRow(v: unknown): CustomRow | null {
  if (!isRecord(v) || typeof v.id !== 'string' || !/^u[0-9a-z]{1,12}$/.test(v.id)) return null;
  const src = parseSource(v.src);
  const title = text(v.title);
  return src && title ? { id: v.id, title, sub: text(v.sub), src } : null;
}

/** Disposition lue (JSON ou objet), complétée et nettoyée : identifiants inconnus et doublons retirés. */
export function normalizeLayout(raw: unknown): HomeLayout {
  let v: unknown = raw;
  if (typeof raw === 'string') {
    try { v = JSON.parse(raw); } catch { v = null; }
  }
  if (!isRecord(v)) return defaultLayout();
  const rows = (Array.isArray(v.rows) ? v.rows : []).map(parseRow).filter((r): r is CustomRow => r !== null).slice(0, MAX_CUSTOM_ROWS);
  const known = new Set([...BLOCK_IDS, ...rows.map((r) => r.id)]);
  const order = [...new Set(strings(v.order).filter((id) => known.has(id)))];
  const hidden = [...new Set(strings(v.hidden).filter((id) => known.has(id)))];
  return { order, hidden, rows };
}

/** Forme enregistrée : clés de titres abrégées (`m3f`), comme l'ordre de « Ma liste ». */
export function serializeLayout(l: HomeLayout): string {
  const rows = l.rows.map((r) => (r.src.k === 'list' ? { ...r, src: { k: 'list', keys: r.src.keys.map(encodeKey).filter(Boolean) } } : r));
  return JSON.stringify({ order: l.order, hidden: l.hidden, rows });
}

/** Vrai si la disposition tient dans le réglage du compte. */
export const fitsSetting = (l: HomeLayout): boolean => new TextEncoder().encode(serializeLayout(l)).length <= SETTING_MAX_BYTES;

// ---------- Ordre ----------

/** Identifiants des rangées ajoutées, puis de l'application, dans l'ordre choisi ; masquées comprises. */
export function fullOrder(l: HomeLayout, available: readonly string[] = BLOCK_IDS): string[] {
  const avail = new Set([...available, ...l.rows.map((r) => r.id)]);
  const out = l.order.filter((id) => avail.has(id));
  const placed = new Set(out);
  // Rangée absente de l'ordre : après sa voisine d'origine (rangées de l'app) ou en tête (rangée ajoutée).
  for (const id of [...BLOCK_IDS, ...l.rows.map((r) => r.id)]) {
    if (!avail.has(id) || placed.has(id)) continue;
    const base = BLOCK_IDS.indexOf(id);
    const prev = base > 0 ? BLOCK_IDS.slice(0, base).reverse().find((p) => placed.has(p)) : undefined;
    const at = prev === undefined ? 0 : out.indexOf(prev) + 1;
    out.splice(at, 0, id);
    placed.add(id);
  }
  return out;
}

/** Rangées à afficher, dans l'ordre. */
export function visibleOrder(l: HomeLayout, available: readonly string[] = BLOCK_IDS): string[] {
  const hidden = new Set(l.hidden);
  return fullOrder(l, available).filter((id) => !hidden.has(id));
}

/** Déplace `id` de `delta` places parmi les rangées visibles (les masquées gardent leur place). */
export function moveBlock(l: HomeLayout, available: readonly string[], id: string, delta: number): HomeLayout {
  const all = fullOrder(l, available);
  const vis = visibleOrder(l, available);
  const i = vis.indexOf(id);
  const j = i + delta;
  if (i === -1 || j < 0 || j >= vis.length) return l;
  const other = vis[j] as string;
  const a = all.indexOf(id);
  const b = all.indexOf(other);
  all[a] = other;
  all[b] = id;
  return { ...l, order: all };
}

/** Pose les rangées visibles dans l'ordre `visible` (glisser-déposer) ; les masquées restent à leur place relative. */
export function reorderVisible(l: HomeLayout, available: readonly string[], visible: readonly string[]): HomeLayout {
  const all = fullOrder(l, available);
  const shown = new Set(visible);
  let i = 0;
  return { ...l, order: all.map((id) => (shown.has(id) ? (visible[i++] ?? id) : id)) };
}

export function setHidden(l: HomeLayout, id: string, hide: boolean): HomeLayout {
  const rest = l.hidden.filter((h) => h !== id);
  return { ...l, hidden: hide ? [...rest, id] : rest };
}

/** Identifiant neuf d'une rangée ajoutée (`u` + base 36). */
export const newRowId = (now: number, salt = 0): string => 'u' + (now + salt).toString(36).slice(-8);

/** Ajoute une rangée à la place choisie. Sans effet au-delà de MAX_CUSTOM_ROWS. */
export function addRow(l: HomeLayout, row: CustomRow, place: Place, available: readonly string[] = BLOCK_IDS): HomeLayout {
  if (l.rows.length >= MAX_CUSTOM_ROWS || l.rows.some((r) => r.id === row.id)) return l;
  const next = { ...l, rows: [...l.rows, row] };
  const all = fullOrder(l, available);
  const at = place === 'top' ? 0 : place === 'bottom' ? all.length : all.indexOf('cont') + 1;
  all.splice(at, 0, row.id);
  return { ...next, order: all };
}

export function removeRow(l: HomeLayout, id: string): HomeLayout {
  return { order: l.order.filter((x) => x !== id), hidden: l.hidden.filter((x) => x !== id), rows: l.rows.filter((r) => r.id !== id) };
}

// ---------- Points de départ ----------

export const PRESETS = [
  { id: 'eq', label: tr('Équilibré') },
  { id: 'cine', label: tr('Cinéphile') },
  { id: 'series', label: tr('Séries d’abord') },
  { id: 'family', label: tr('Famille') },
  { id: 'mini', label: tr('Minimal') },
] as const;
export type PresetId = (typeof PRESETS)[number]['id'];

const PRESET_DEFS: Record<PresetId, { first: string[]; hide: string[] }> = {
  eq: { first: [], hide: [] },
  cine: { first: ['cont', 'scenes', 'ed', 'ai', 'wk', 'up', 'feat'], hide: ['live', 'tonight', 'shows', 'chan', 'social'] },
  series: { first: ['cont', 'follow', 'later', 'tonight', 'up', 'ai'], hide: ['feat', 'col'] },
  family: { first: ['cont', 'lib', 'feat', 'top', 'later'], hide: ['wk', 'up', 'live', 'social', 'shows'] },
  mini: { first: ['cont', 'later', 'ai'], hide: BLOCK_IDS.filter((id) => !['cont', 'later', 'ai'].includes(id)) },
};

/** Applique un point de départ : rangées de tête puis le reste par défaut ; les rangées ajoutées restent, après la tête. */
export function applyPreset(l: HomeLayout, id: PresetId): HomeLayout {
  const def = PRESET_DEFS[id];
  const custom = l.rows.map((r) => r.id);
  const rest = BLOCK_IDS.filter((b) => !def.first.includes(b));
  return { rows: l.rows, order: [...def.first.slice(0, 1), ...custom, ...def.first.slice(1), ...rest], hidden: [...def.hide] };
}

/** Point de départ que la disposition reproduit exactement, ou null. */
export function presetOf(l: HomeLayout): PresetId | null {
  const same = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
  const ids = PRESETS.map((p) => p.id);
  return ids.find((p) => {
    const ref = applyPreset(l, p);
    return same(fullOrder(ref), fullOrder(l)) && same([...ref.hidden].sort(), [...l.hidden].sort());
  }) ?? null;
}

// ---------- Stockage et synchronisation ----------

const listeners = new Set<() => void>();
let dirty = false;

/** Appelé quand la disposition du profil change (éditeur, menu d'une rangée, autre appareil). */
export function onLayoutChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Vrai une fois après un changement : l'accueil se redessine à son retour à l'écran. */
export function consumeLayoutDirty(): boolean {
  const was = dirty;
  dirty = false;
  return was;
}

function readLocal(): string | null {
  try { return localStorage.getItem(storageKey()); } catch { return null; }
}

function writeLocal(code: string): void {
  try { localStorage.setItem(storageKey(), code); } catch { /* stockage indisponible : la disposition vaut pour cette visite */ }
}

/** Disposition du profil courant (par défaut si rien n'est enregistré). */
export function getLayout(): HomeLayout {
  return normalizeLayout(readLocal());
}

/** Enregistre sur l'appareil, puis sur le compte en mode serveur. Faux si la disposition est trop grande pour le compte. */
export async function saveLayout(l: HomeLayout): Promise<boolean> {
  if (!fitsSetting(l)) return false;
  const code = serializeLayout(l);
  writeLocal(code);
  dirty = true;
  listeners.forEach((fn) => fn());
  if (isServerMode() && auth.profile) await api.putSettings(auth.profile.id, { [SETTING_KEY]: code }).catch(() => undefined);
  return true;
}

/** Relit la disposition sur le compte (changée sur un autre appareil). Vrai si elle a changé. */
export async function loadLayout(): Promise<boolean> {
  if (!isServerMode() || !auth.profile) return false;
  const id = auth.profile.id;
  try {
    const { settings } = await api.getSettings(id);
    const raw = settings[SETTING_KEY];
    if (auth.profile?.id !== id || typeof raw !== 'string' || raw === readLocal()) return false;
    writeLocal(raw);
    return true;
  } catch {
    return false;
  }
}
