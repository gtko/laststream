import { catalogDisplay, fetchCatalogPage, readAddonCatalogs, type Meta } from '../data/addonCatalog';
import { addonCatalogHash, addonMetaHash, addonSlug } from './addonRoutes';
import { t } from '../i18n';

const enc = encodeURIComponent;

const ADDON_PREVIEW_PREFIX = 'laststream.addonMetaPreview:';
export const addonPreviewKey = (slug: string, type: string, id: string) => ADDON_PREVIEW_PREFIX + slug + ':' + type + ':' + id;

const TYPE_LABELS = new Map([['movie', t('Film')], ['series', t('Série')], ['tv', t('Série')], ['channel', t('Chaîne')]]);
export const addonTypeLabel = (type: string) => TYPE_LABELS.get(type) ?? type;

const safeImage = (v: unknown) => (typeof v === 'string' && /^https?:\/\//i.test(v.trim()) ? v.trim() : '');
const yearOf = (v: unknown) => {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v : '';
  const m = /\d{4}/.exec(s);
  return m ? m[0] : '';
};

export function previewOf(meta: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const k of ['id', 'name', 'type', 'poster', 'background', 'logo', 'description', 'releaseInfo', 'runtime', 'imdbRating', 'genres', 'director', 'cast']) {
    const v = meta[k];
    if (typeof v === 'string') out[k] = v.slice(0, k === 'description' ? 1000 : 300);
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (Array.isArray(v)) {
      const list = v.filter((x) => typeof x === 'string').slice(0, 30).map((x) => x.slice(0, 120));
      if (list.length) out[k] = list;
    }
  }
  for (const k of ['poster', 'background', 'logo']) if (k in out) out[k] = safeImage(out[k]);
  return out;
}

export function addonItemOf(meta: Meta, addonKey: string, type: string) {
  const genres = Array.isArray(meta.genres) ? meta.genres.filter((g: unknown) => typeof g === 'string') : [];
  return {
    key: `addon:${addonSlug(addonKey)}:${enc(type)}:${enc(meta.id)}`,
    slug: addonSlug(addonKey),
    id: meta.id,
    type,
    name: meta.name,
    poster: safeImage(meta.poster),
    backdrop: safeImage(meta.background),
    year: yearOf(meta.releaseInfo ?? meta.year),
    genre: genres[0] || '',
    genreIds: [],
    originCountry: [],
    href: addonMetaHash(addonKey, type, meta.id),
    preview: previewOf(meta),
  };
}

export function rememberMetaPreview(item: { slug: string; type: string; id: string; preview: unknown }) {
  try {
    globalThis.sessionStorage?.setItem(addonPreviewKey(item.slug, item.type, item.id), JSON.stringify(item.preview));
  } catch {
  }
}

export function addonRowId(addonKey: string, type: string, catId: string) {
  return `addon:${addonSlug(addonKey)}:${enc(type)}:${enc(catId)}`;
}

export function addonHomeRows() {
  const rows = [];
  for (const [addonKey, entry] of Object.entries(readAddonCatalogs())) {
    if (!entry.home) continue;
    for (const cat of entry.catalogs) {
      if (catalogDisplay(cat) !== 'home') continue;
      rows.push({
        id: addonRowId(addonKey, cat.type, cat.id),
        title: `${cat.name} · ${entry.name}`,
        kind: 'poster',
        fetch: { k: 'addon', addonKey, type: cat.type, catId: cat.id },
        minItems: 1,
        browseHref: addonCatalogHash(addonKey, cat.type, cat.id),
      });
    }
  }
  return rows;
}

export async function resolveAddonRow(def: { title: string; fetch: { addonKey: string; type: string; catId: string } }, page = 1, http?: Parameters<typeof fetchCatalogPage>[3]) {
  if (page > 1) return { title: def.title, raw: 0, items: [] };
  const { addonKey, type, catId } = def.fetch;
  const entry = readAddonCatalogs()[addonKey];
  const cat = entry ? entry.catalogs.find((c) => c.type === type && c.id === catId) : undefined;
  if (!entry || !cat || catalogDisplay(cat) !== 'home') return null;
  const res = await fetchCatalogPage(entry, cat, {}, http);
  if (res.error || !res.metas.length) return null;
  return { title: def.title, raw: res.metas.length, items: res.metas.map((m) => addonItemOf(m, addonKey, type)) };
}
