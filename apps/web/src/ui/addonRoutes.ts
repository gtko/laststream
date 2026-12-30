import { readAddonCatalogs } from '../data/addonCatalog';

const enc = encodeURIComponent;
const PREFIX = '#/addon/';
const SLUG = /^[0-9a-f]{16}$/;

export function addonSlug(addonKey: string) {
  let h = 0xcbf29ce484222325n;
  for (const b of new TextEncoder().encode(addonKey)) h = BigInt.asUintN(64, (h ^ BigInt(b)) * 0x100000001b3n);
  return h.toString(16).padStart(16, '0');
}

export function addonCatalogHash(addonKey: string, type: string, catId: string) {
  return `${PREFIX}${addonSlug(addonKey)}/${enc(type)}/${enc(catId)}`;
}

export function addonMetaHash(addonKey: string, type: string, id: string) {
  return `${PREFIX}${addonSlug(addonKey)}/${enc(type)}/meta/${enc(id)}`;
}

export function resolveAddonSlug(slug: unknown, registry = readAddonCatalogs()) {
  if (typeof slug !== 'string' || !SLUG.test(slug)) return null;
  return Object.keys(registry).find((key) => addonSlug(key) === slug) ?? null;
}

const decodeSegment = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
};

export function parseAddonHash(path: unknown) {
  if (typeof path !== 'string') return null;
  const m = /^#?\/addon\/([^/]+)\/(.*)$/.exec(path);
  if (!m || !SLUG.test(m[1] as string)) return null;
  const slug = m[1] as string;
  const parts = (m[2] as string).split('/');
  if (parts.length === 2) {
    const type = decodeSegment(parts[0] as string);
    const catId = decodeSegment(parts[1] as string);
    return type && catId ? { kind: 'catalog', addonSlug: slug, type, catId } : null;
  }
  if (parts.length === 3 && parts[1] === 'meta') {
    const type = decodeSegment(parts[0] as string);
    const id = decodeSegment(parts[2] as string);
    return type && id ? { kind: 'meta', addonSlug: slug, type, id } : null;
  }
  return null;
}
