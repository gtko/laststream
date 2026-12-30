const BASE = 'https://image.tmdb.org/t/p/';
const FULL = /^https:\/\/image\.tmdb\.org\/t\/p\/(w\d{2,4}|h\d{2,4}|original)\/[\w-]+\.(?:jpe?g|png|webp)$/i;
const PATH = /^\/[\w-]+\.(?:jpe?g|png|webp)$/i;

export function safeTmdbImage(p: unknown, size = 'w342') {
  if (typeof p !== 'string') return null;
  if (FULL.test(p)) return p;
  if (PATH.test(p) && /^(w\d{2,4}|h\d{2,4}|original)$/.test(size)) return BASE + size + p;
  return null;
}

export function cssUrl(url: unknown) {
  return typeof url === 'string' && FULL.test(url) ? 'url("' + url + '")' : '';
}
