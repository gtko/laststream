import { normTitle } from './searchRank';

const STUDIO_MIN_CHARS = 3;
const STUDIO_MAX_WORDS = 3;
const STUDIO_COMPANY_PAGES = 3;
const STUDIO_MAX_COMPANIES = 60;
export const STUDIO_MIN_FILMS = 8;
const STUDIO_MIN_VOTES = '30';

interface Company { id?: number | null; name: string }
type TmdbFn = (path: string, params: Record<string, string>) => Promise<{ results?: Company[]; total_pages?: number } | null>;

export function studioQueryOk(q: string) {
  const n = normTitle(q);
  return n.length >= STUDIO_MIN_CHARS && n.split(' ').length <= STUDIO_MAX_WORDS;
}

const FILLER = new Set(('tous toutes tout les le la l des de du d un une et en par avec mes voir liste film films dessin dessins anime animes ' +
  'animation serie series studio studios classique classiques produit produits realise realises ' +
  'all the of by from movie movies film cartoon cartoons show shows series studio studios every list').split(' '));

export function studioCandidate(q: string) {
  if (studioQueryOk(q) && !normTitle(q).split(' ').some((w) => FILLER.has(w))) return String(q).trim();
  const rest = normTitle(q).split(' ').filter((w) => w && !FILLER.has(w)).join(' ');
  return studioQueryOk(rest) ? rest : null;
}

export function companyMatches(name: string, q: string) {
  const words = normTitle(name).split(' ').filter(Boolean);
  const qWords = normTitle(q).split(' ').filter(Boolean);
  if (!words.length || !qWords.length) return false;
  return qWords.every((w) => words.some((n) => n.startsWith(w)));
}

export function studioIds(companies: (Company | null | undefined)[] | null | undefined, q: string) {
  const ids: number[] = [];
  for (const c of companies || []) {
    if (!c || c.id == null || !companyMatches(c.name, q) || ids.includes(c.id)) continue;
    ids.push(c.id);
    if (ids.length >= STUDIO_MAX_COMPANIES) break;
  }
  return ids;
}

export function studioLabel(companies: (Company | null)[] | null | undefined, q: string) {
  const nq = normTitle(q);
  const same = (companies || []).find((c) => c && normTitle(c.name) === nq);
  if (same) return same.name;
  return String(q).trim().replace(/(^|\s)(\p{L})/gu, (_, sp: string, l: string) => sp + l.toUpperCase());
}

export function studioParams(ids: number[], page: number) {
  return {
    with_companies: ids.join('|'),
    sort_by: 'popularity.desc',
    'vote_count.gte': STUDIO_MIN_VOTES,
    include_adult: 'false',
    ...(page > 1 ? { page: String(page) } : {}),
  };
}

export async function findStudio(query: string, tmdb: TmdbFn) {
  const q = studioCandidate(query);
  if (!q) return null;
  const first = await tmdb('search/company', { query: q.trim() });
  let companies: Company[] = (first && first.results) || [];
  if (!studioIds(companies, q).length) return null;
  const pages = Math.min(STUDIO_COMPANY_PAGES, Number((first as { total_pages?: number }).total_pages) || 1);
  if (pages > 1) {
    const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, i) =>
      tmdb('search/company', { query: q.trim(), page: String(i + 2) }).catch(() => null)));
    for (const r of rest) companies = companies.concat((r && r.results) || []);
  }
  const ids = studioIds(companies, q);
  return ids.length ? { name: studioLabel(companies, q), ids } : null;
}
