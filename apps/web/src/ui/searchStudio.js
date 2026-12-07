/* Studios dans la recherche : « disney », « pixar », « ghibli »… ne trouvent par leur titre qu'une poignée de films
 * (ceux qui portent le nom). On cherche donc aussi les sociétés de production TMDB dont le nom correspond, puis tous
 * les films qu'elles ont produits (discover/movie with_companies), classés par popularité.
 * Les fonctions pures (correspondance, paramètres) sont testées ; le réseau passe par `tmdb`. */
import { normTitle } from './searchRank.js';

/** Lettres minimales d'une requête pour chercher un studio (« fo » ne doit pas déclencher Fox). */
export const STUDIO_MIN_CHARS = 3;
/** Mots au plus : au-delà, c'est un titre ou une description, pas un nom de studio. */
export const STUDIO_MAX_WORDS = 3;
/** Pages de sociétés lues au plus (20 par page) : « disney » en compte des dizaines (Animation, Pictures, Disneytoon…). */
export const STUDIO_COMPANY_PAGES = 3;
/** Sociétés gardées au plus dans le filtre with_companies (longueur d'URL). */
export const STUDIO_MAX_COMPANIES = 60;
/** Films à afficher au moins pour montrer la section : écarte les petites sociétés homonymes (« Batman Productions »). */
export const STUDIO_MIN_FILMS = 8;
/** Votes minimum d'un film du studio : retire les fiches vides sans masquer les classiques. */
export const STUDIO_MIN_VOTES = '30';

/** La requête peut-elle être un nom de studio ? */
export function studioQueryOk(q) {
  const n = normTitle(q);
  return n.length >= STUDIO_MIN_CHARS && n.split(' ').length <= STUDIO_MAX_WORDS;
}

/** Mots sans rapport avec le nom du studio, retirés d'une phrase (« tous les films de Disney » → « disney »). */
const FILLER = new Set(('tous toutes tout les le la l des de du d un une et en par avec mes voir liste film films dessin dessins anime animes ' +
  'animation serie series studio studios classique classiques produit produits realise realises ' +
  'all the of by from movie movies film cartoon cartoons show shows series studio studios every list').split(' '));

/**
 * Nom de studio à chercher : la requête elle-même si elle est courte, sinon ce qui reste d'une phrase une fois retirés
 * les mots de liaison (« tous les films de Disney », « films Pixar »). null si rien d'exploitable.
 */
export function studioCandidate(q) {
  if (studioQueryOk(q) && !normTitle(q).split(' ').some((w) => FILLER.has(w))) return String(q).trim();
  const rest = normTitle(q).split(' ').filter((w) => w && !FILLER.has(w)).join(' ');
  return studioQueryOk(rest) ? rest : null;
}

/**
 * Une société correspond si chaque mot de la requête commence un mot de son nom
 * (« disney » → Walt Disney Pictures, Disneytoon Studios ; « ghibli » → Studio Ghibli).
 */
export function companyMatches(name, q) {
  const words = normTitle(name).split(' ').filter(Boolean);
  const qWords = normTitle(q).split(' ').filter(Boolean);
  if (!words.length || !qWords.length) return false;
  return qWords.every((w) => words.some((n) => n.startsWith(w)));
}

/** Identifiants des sociétés retenues, sans doublon, dans l'ordre de TMDB, au plus STUDIO_MAX_COMPANIES. */
export function studioIds(companies, q) {
  const ids = [];
  for (const c of companies || []) {
    if (!c || c.id == null || !companyMatches(c.name, q) || ids.includes(c.id)) continue;
    ids.push(c.id);
    if (ids.length >= STUDIO_MAX_COMPANIES) break;
  }
  return ids;
}

/** Nom affiché : la société au nom identique à la requête si elle existe, sinon la requête avec ses majuscules. */
export function studioLabel(companies, q) {
  const nq = normTitle(q);
  const same = (companies || []).find((c) => c && normTitle(c.name) === nq);
  if (same) return same.name;
  return String(q).trim().replace(/(^|\s)(\p{L})/gu, (_, sp, l) => sp + l.toUpperCase());
}

/** Paramètres discover/movie d'une page de films du studio. */
export function studioParams(ids, page) {
  return {
    with_companies: ids.join('|'),
    sort_by: 'popularity.desc',
    'vote_count.gte': STUDIO_MIN_VOTES,
    include_adult: 'false',
    ...(page > 1 ? { page: String(page) } : {}),
  };
}

/**
 * Cherche le studio de la requête : { name, ids } ou null. `tmdb` est la fonction d'accès (injectée pour les tests).
 * Lit la première page de sociétés, puis les suivantes seulement si la première contient déjà une correspondance.
 */
export async function findStudio(query, tmdb) {
  const q = studioCandidate(query);
  if (!q) return null;
  const first = await tmdb('search/company', { query: q.trim() });
  let companies = (first && first.results) || [];
  if (!studioIds(companies, q).length) return null;
  const pages = Math.min(STUDIO_COMPANY_PAGES, Number(first.total_pages) || 1);
  if (pages > 1) {
    const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, i) =>
      tmdb('search/company', { query: q.trim(), page: String(i + 2) }).catch(() => null)));
    for (const r of rest) companies = companies.concat((r && r.results) || []);
  }
  const ids = studioIds(companies, q);
  return ids.length ? { name: studioLabel(companies, q), ids } : null;
}
