import { appFetch } from './crossFetch';
import { t, intlLocale } from '../i18n';

export const MODELS_URL = 'https://openrouter.ai/api/v1/models';
export const CACHE_KEY = 'ls_openrouter_models_v1';
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 12_000;

export const ESTIMATE_RUNS = 100;
export const ESTIMATE_INPUT_TOKENS = 1500;
export const ESTIMATE_OUTPUT_TOKENS = 400;

const ECO_MAX_PER_M = 1;
const LONG_CONTEXT_MIN = 500_000;

export interface OrModel {
  id: string;
  name: string;
  provider: string;
  ctx: number;
  inPrice: number | null;
  outPrice: number | null;
}

export type SortKey = 'price' | 'ctx' | 'name';

function perMillion(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1e6 * 1e6) / 1e6;
}

const titleCase = (slug: string) => slug.split(/[-_]/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

export function parseModels(json: unknown): OrModel[] {
  const data = json && typeof json === 'object' && Array.isArray((json as { data?: unknown }).data) ? (json as { data: unknown[] }).data : [];
  const raw: { id: string; name: string; slug: string; label: string; ctx: number; inPrice: number | null; outPrice: number | null }[] = [];
  const seen = new Set<string>();
  const slugLabel = new Map<string, string>();
  for (const it of data) {
    if (!it || typeof it !== 'object') continue;
    const m = it as Record<string, unknown>;
    const id = typeof m.id === 'string' ? m.id.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const slug = id.includes('/') ? id.slice(0, id.indexOf('/')) : '';
    const full = typeof m.name === 'string' && m.name.trim() ? m.name.trim() : id;
    const colon = full.indexOf(': ');
    const prefix = colon > 0 ? full.slice(0, colon).trim() : '';
    if (prefix && slug && !slugLabel.has(slug)) slugLabel.set(slug, prefix);
    const name = (colon > 0 ? full.slice(colon + 2) : full).replace(/\s*\(free\)\s*$/i, '').trim() || id;
    const pricing = m.pricing && typeof m.pricing === 'object' ? (m.pricing as Record<string, unknown>) : {};
    const top = m.top_provider && typeof m.top_provider === 'object' ? (m.top_provider as Record<string, unknown>) : {};
    const ctxRaw = Number(m.context_length ?? top.context_length);
    raw.push({ id, name, slug, label: prefix, ctx: Number.isFinite(ctxRaw) && ctxRaw > 0 ? ctxRaw : 0, inPrice: perMillion(pricing.prompt), outPrice: perMillion(pricing.completion) });
  }
  return raw.map((r) => ({
    id: r.id, name: r.name, ctx: r.ctx, inPrice: r.inPrice, outPrice: r.outPrice,
    provider: r.label || slugLabel.get(r.slug) || titleCase(r.slug || 'autres'),
  })).sort((a, b) => a.name.localeCompare(b.name, intlLocale()));
}

export function isFreeModel(m: OrModel): boolean {
  return /:free$/i.test(m.id) || (m.inPrice === 0 && m.outPrice === 0);
}

export function badges(m: OrModel): { free: boolean; eco: boolean; long: boolean } {
  const free = isFreeModel(m);
  const priced = m.inPrice !== null && m.outPrice !== null;
  return { free, eco: !free && priced && (m.inPrice as number) + (m.outPrice as number) <= ECO_MAX_PER_M, long: m.ctx >= LONG_CONTEXT_MIN };
}

const NBSP = ' ';

export function money(n: number): string {
  if (n === 0) return '0' + NBSP + '$';
  const digits = n < 0.1 ? 3 : 2;
  return n.toLocaleString(intlLocale(), { minimumFractionDigits: 2, maximumFractionDigits: digits }) + NBSP + '$';
}

export function priceLabel(m: OrModel): string {
  if (isFreeModel(m)) return t('Gratuit');
  if (m.inPrice === null || m.outPrice === null) return t('Prix variable');
  return money(m.inPrice) + ' / ' + money(m.outPrice);
}

export function ctxLabel(ctx: number): string {
  if (!ctx) return '';
  if (ctx >= 1e6) return (Math.round(ctx / 1e4) / 100).toLocaleString(intlLocale()) + NBSP + 'M';
  return Math.round(ctx / 1000) + NBSP + 'k';
}

export function estimateCost(m: OrModel): number | null {
  if (isFreeModel(m)) return 0;
  if (m.inPrice === null || m.outPrice === null) return null;
  return (ESTIMATE_RUNS * (ESTIMATE_INPUT_TOKENS * m.inPrice + ESTIMATE_OUTPUT_TOKENS * m.outPrice)) / 1e6;
}

export function estimateText(m: OrModel | undefined): string {
  const per = ' ' + t('pour {ESTIMATE_RUNS} recommandations', { ESTIMATE_RUNS });
  if (m && isFreeModel(m)) return t('≈ 0{NBSP}${per} (modèle gratuit, débit limité par OpenRouter).', { NBSP, per });
  const cost = m ? estimateCost(m) : null;
  if (cost === null) return t('Coût inconnu pour cet identifiant : vérifie son prix sur openrouter.ai.');
  if (cost < 0.005) return t('≈ moins de 0,01{NBSP}${per}.', { NBSP, per });
  return '≈ ' + cost.toLocaleString(intlLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + NBSP + '$' + per + '.';
}

export const normalize = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function filterModels(list: OrModel[], query: string): OrModel[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((m) => {
    const hay = normalize(m.name + ' ' + m.provider + ' ' + m.id);
    return words.every((w) => hay.includes(w));
  });
}

const totalPrice = (m: OrModel) => (isFreeModel(m) ? 0 : m.inPrice === null || m.outPrice === null ? Infinity : m.inPrice + m.outPrice);
const COMPARE: Record<SortKey, (a: OrModel, b: OrModel) => number> = {
  price: (a, b) => totalPrice(a) - totalPrice(b) || a.name.localeCompare(b.name, intlLocale()),
  ctx: (a, b) => b.ctx - a.ctx || a.name.localeCompare(b.name, intlLocale()),
  name: (a, b) => a.name.localeCompare(b.name, intlLocale()) || a.id.localeCompare(b.id),
};

export function groupModels(list: OrModel[], sort: SortKey): { provider: string; models: OrModel[] }[] {
  const groups = new Map<string, OrModel[]>();
  for (const m of list) {
    const g = groups.get(m.provider);
    if (g) g.push(m); else groups.set(m.provider, [m]);
  }
  return Array.from(groups, ([provider, models]) => ({ provider, models: models.slice().sort(COMPARE[sort]) }))
    .sort((a, b) => a.provider.localeCompare(b.provider, 'fr', { sensitivity: 'base' }));
}

interface CacheEntry { at: number; models: OrModel[] }

const LEGACY_CACHE_KEY = 'ls_openrouter_models';
let legacyCleared = false;

function readCache(): CacheEntry | null {
  if (!legacyCleared) {
    legacyCleared = true;
    try { globalThis.localStorage?.removeItem(LEGACY_CACHE_KEY); } catch {}
  }
  try {
    const raw = globalThis.localStorage?.getItem(CACHE_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as CacheEntry;
    if (!c || typeof c.at !== 'number' || !Array.isArray(c.models)) return null;
    const models = c.models.filter((m) => m && typeof m.id === 'string' && typeof m.name === 'string');
    return { at: c.at, models };
  } catch {
    return null;
  }
}

export function cachedModels(now = Date.now()): OrModel[] | null {
  const c = readCache();
  return c && now - c.at >= 0 && now - c.at < CACHE_TTL_MS && c.models.length ? c.models : null;
}

export async function loadModels(opts: { force?: boolean; now?: number } = {}): Promise<OrModel[]> {
  const now = opts.now ?? Date.now();
  if (!opts.force) {
    const fresh = cachedModels(now);
    if (fresh) return fresh;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await appFetch(MODELS_URL, { method: 'GET', headers: { Accept: 'application/json' }, credentials: 'omit', signal: ctrl.signal });
    if (!res.ok) throw new Error(t('HTTP {status}', { status: res.status }));
    const models = parseModels(await res.json());
    if (!models.length) throw new Error(t('Liste vide'));
    try { globalThis.localStorage?.setItem(CACHE_KEY, JSON.stringify({ at: now, models } satisfies CacheEntry)); } catch {}
    return models;
  } catch (err) {
    const stale = readCache();
    if (stale && stale.models.length) return stale.models;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
