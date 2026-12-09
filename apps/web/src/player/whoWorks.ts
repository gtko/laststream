/*
 * Filmographie d'un acteur pour le panneau « Qui est à l'écran ? » (LAST-1706) : montrée par-dessus le film en pause, avec
 * « À regarder plus tard » sur chaque titre. Chargé avec le calque, pas au démarrage.
 */
// Aucun import de code : un module du démarrage importé ici serait découpé à part et alourdirait le démarrage.
import type { CastPerson } from '../faces/match';
import type { Work } from './whoView';

/** Rôle d'un acteur tel que TMDB le renvoie (combined_credits.cast). */
interface CastCredit {
  id?: number; media_type?: string; title?: string; name?: string; character?: string; genre_ids?: number[];
  release_date?: string; first_air_date?: string; poster_path?: string | null; vote_count?: number;
}
type Tmdb = (path: string, params: Record<string, string>) => Promise<{ combined_credits?: { cast?: CastCredit[] } } | null>;
type RankedWork = Omit<Work, 'current'> & { votes: number };

const IMG92 = (path: string | null | undefined): string => (path ? 'https://image.tmdb.org/t/p/w92' + path : '');

/** Titres de plateau ou d'actualité, apparitions « dans son propre rôle » : pas de la filmographie. */
const NOISE_GENRES = [10767, 10763];
const IS_SELF = /\b(self|himself|herself|lui-même|elle-même|archive|footage|uncredited|non crédité)\b/i;
/** Titres montrés au plus dans le panneau ; la page complète reste à un clic. */
const MAX_WORKS = 40;
const worksCache = new Map<string, Promise<RankedWork[]>>();

/**
 * Filmographie d'un acteur pour le panneau, sans quitter le film : ses rôles (films et séries), les plus connus d'abord,
 * le titre en cours marqué.
 */
export function worksOf(person: CastPerson, p: { req?: { key?: string } } | null, tmdb: Tmdb): Promise<Work[]> {
  const id = String(person.id);
  if (!worksCache.has(id)) {
    const q = tmdb('person/' + id, { append_to_response: 'combined_credits' }).then((raw) => {
      const seen = new Map<string, RankedWork>();
      for (const c of (raw && raw.combined_credits && raw.combined_credits.cast) || []) {
        if (!c || !c.id || (c.media_type !== 'movie' && c.media_type !== 'tv')) continue;
        if (IS_SELF.test(c.character || '') || (c.genre_ids || []).some((g) => NOISE_GENRES.includes(g))) continue;
        const key = c.media_type + ':' + c.id;
        const prev = seen.get(key);
        if (prev) { if (!prev.role && c.character) prev.role = c.character; continue; }
        seen.set(key, {
          key, id: c.id, type: c.media_type, title: c.title || c.name || '', year: String(c.release_date || c.first_air_date || '').slice(0, 4),
          poster: IMG92(c.poster_path), posterPath: c.poster_path || '', role: c.character || '', votes: c.vote_count || 0,
        });
      }
      return [...seen.values()].filter((w) => w.title).sort((a, b) => b.votes - a.votes).slice(0, MAX_WORKS);
    });
    q.catch(() => worksCache.delete(id));
    worksCache.set(id, q);
  }
  const current = p && p.req && p.req.key;
  return (worksCache.get(id) as Promise<RankedWork[]>).then((list) => list.map(({ votes: _v, ...w }) => ({ ...w, current: w.key === current })));
}

/** Données TMDB minimales d'un titre de la filmographie, pour l'ajouter à « À regarder plus tard ». */
export function workRaw(w: Pick<Work, 'id' | 'type' | 'title' | 'posterPath' | 'year'>): Record<string, string | number | null> {
  const raw: Record<string, string | number | null> = { id: w.id, poster_path: w.posterPath || null, release_date: w.year ? w.year + '-01-01' : '' };
  raw[w.type === 'tv' ? 'name' : 'title'] = w.title;
  return raw;
}
