/* Disponibilité des films récents : un film seulement en salle n'est pas « jouable » (ni rangées, ni recherche, ni mise en avant). */
import { tmdb } from '../data/lt';
import { availOf } from './catalog.js';
import { dayDiff } from './dates';

/** Disponibilité d'un film : en ligne, ou au cinéma depuis une date. */
interface Avail { available: boolean; cinemaSince?: string | null }
/** Titre de catalogue examiné (seuls type, date et identifiant comptent). */
interface AvailItem { type?: string; date?: string; id?: unknown }
const cache = new Map<unknown, Promise<Avail>>();
const RECENT_DAYS = 150;

/** { available, cinemaSince } d'un film ; une requête par film (détail avec dates de sortie et fournisseurs), mise en cache. */
function availability(id: unknown): Promise<Avail> {
  if (!cache.has(id)) {
    const p = tmdb('movie/' + id, { append_to_response: 'release_dates,watch/providers' }).then(availOf);
    p.catch(() => cache.delete(id));
    cache.set(id, p);
  }
  return cache.get(id) as Promise<Avail>;
}


const isRecentMovie = (it: AvailItem) => it.type === 'movie' && it.date && dayDiff(it.date) > -RECENT_DAYS;

/**
 * Garde les titres jouables. Séries et films anciens passent sans requête ; les films récents sont vérifiés.
 * Sans réponse (erreur réseau), le titre est gardé : on ne masque rien sur une incertitude.
 * Avec `cinema: true`, ne garde au contraire que les films uniquement en salle (rangée « Au cinéma en ce moment »).
 */
export async function filterAvailable<T>(items: T[], opts?: { cinema?: boolean }): Promise<T[]> {
  const cinema = !!(opts && opts.cinema);
  const checked = await Promise.all(items.map(async (it) => {
    if (!isRecentMovie(it as AvailItem)) return { it, a: null };
    try { return { it, a: await availability((it as AvailItem).id) }; } catch (_) { return { it, a: null }; }
  }));
  if (cinema) {
    return checked.filter(({ a }) => a && !a.available && a.cinemaSince).map(({ it, a }) => Object.assign(it as object, { cinema: (a as Avail).cinemaSince }) as T);
  }
  return checked.filter(({ a }) => !a || a.available).map(({ it }) => it);
}
