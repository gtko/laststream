/*
 * Personnages dessinés ou numériques (LAST-1719) côté lecteur : titre lu, personnages et images de référence, préparation
 * pendant la lecture. Chargé à la demande par sessionWho.js (rien au démarrage) ; les calculs sont dans ../faces/characters.ts.
 */
import { httpFetch } from '../data/network';

const titleOf = (p) => p.model || p.whoModel || null;

/** Titre lu, pour choisir le wiki et AniList : nom anglais (TMDB), nom d'origine, studios et chaînes. */
async function titleInfo(p, animated, tmdb) {
  const req = p.req || {};
  const m = titleOf(p) || {};
  const en = await tmdb(req.type + '/' + req.id, { language: 'en-US' }).catch(() => null);
  return {
    key: req.type + ':' + req.id,
    english: (en && (en.title || en.name)) || m.original || m.name || '',
    original: m.original || (en && (en.original_title || en.original_name)) || '',
    companies: [...(m.companies || []), ...(m.networks || []), ...((en && en.production_companies) || []).map((c) => c.name), ...((en && en.networks) || []).map((c) => c.name)],
    animated,
    // Anime : animation d'origine japonaise (même règle que data/anime.ts, sans l'importer ici : découpage des fichiers).
    anime: animated && ((m.origLangCode || (en && en.original_language)) === 'ja' || [...(m.originCountry || []), ...((en && en.origin_country) || [])].includes('JP')),
  };
}

const storage = () => { try { return window.localStorage; } catch (_) { return null; } };

const fetchJson = (url, init) => httpFetch(url, { ...init, credentials: 'omit', referrerPolicy: 'no-referrer' })
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error('http-' + r.status))));

/**
 * Personnages du titre avec leurs images, une fois par lecture (le wiki n'est demandé qu'une fois par mois et par titre).
 * `cast` : casting élargi (promesse) ; `stillsOf(person)` : images TMDB du titre où le comédien est identifié ;
 * `current()` : ce titre est toujours celui du lecteur ; `tmdb` : client TMDB de l'app (passé pour ne rien importer ici).
 */
export function charRefsOf(p, cast, animated, stillsOf, current, tmdb) {
  if (!p.whoChars) {
    const alive = current;
    p.whoChars = (async () => {
      const [{ charRefs }, people, info] = await Promise.all([import('../faces/charRefs'), cast, titleInfo(p, animated, tmdb)]);
      return charRefs(people, info, { fetchJson, stillsOf, storage: storage() }, alive);
    })();
    p.whoChars.then((refs) => {
      if (!refs.length && !current()) p.whoChars = null;
      else p.whoCharsReady = refs.length > 0;
    }, () => { p.whoChars = null; });
  }
  return p.whoChars;
}

/** Pendant la lecture : empreintes des images des personnages, en arrière-plan (rien n'est affiché). */
export async function warmChars(p, cast, animated, stillsOf, current, tmdb) {
  const refs = await charRefsOf(p, cast, animated, stillsOf, current, tmdb);
  if (!refs.length || !current()) return;
  const c = await import('../faces/characters');
  await c.warmChars(refs, () => current() && !document.hidden);
}

/** Têtes de l'image en pause comparées aux personnages (voir identifyChars). */
export async function identifyCharsFor(p, cast, animated, stillsOf, current, tmdb, frame, opts) {
  // Film en prises de vues réelles : seulement ce qui est déjà prêt (la pause n'attend ni le wiki ni les calculs).
  if (!animated && !p.whoCharsReady) return { matches: [], ranking: [] };
  const refs = await charRefsOf(p, cast, animated, stillsOf, current, tmdb);
  if (!refs.length) return { matches: [], ranking: [] };
  const c = await import('../faces/characters');
  return c.identifyChars(frame, refs, { ...opts, warmCold: animated });
}
