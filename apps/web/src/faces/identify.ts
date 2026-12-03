/*
 * « Qui est à l'écran ? » : enchaînement complet sur une image, commun au calque de la page (web, coque PC) et au lecteur
 * natif Android. Deux passes : d'abord la photo de profil de chaque personne du casting, puis, pour les seuls visages encore
 * incertains, d'autres photos des acteurs qui leur ressemblent le plus (autres angles, autres âges). On ne paie ces photos
 * supplémentaires que là où elles peuvent changer la réponse.
 */
import { castPrints, facesIn, learn } from './recognize';
import { matchFaces, type CastPerson, type CastRef, type FaceFound, type FaceMatch, type FaceSpot } from './match';

/** Acteurs dont on va chercher d'autres photos, au plus, pour l'ensemble des visages incertains. */
const MAX_EXTRA_PEOPLE = 8;
/**
 * Premiers rôles comparés d'abord (le casting est rangé par importance) : si tous les visages y sont reconnus avec
 * certitude, on ne calcule pas le reste du casting (LAST-1709).
 */
const PRIMARY = 12;

export interface Identified { found: FaceFound[]; matches: FaceMatch[] }

export interface IdentifyOptions {
  /**
   * Autres images d'un acteur (adresses TMDB), chargées à la demande : `photos`, d'autres portraits ; `stills`, des images
   * du titre où il est identifié. Listes vides si indisponible.
   */
  morePhotos?(person: CastPerson): Promise<{ photos: string[]; stills?: string[] }>;
  /** Étape en cours, pour l'affichage : `faces` (recherche des visages), `cast` (fait / total), `refine`. */
  progress?(step: 'faces' | 'cast' | 'refine', done?: number, total?: number, person?: CastPerson): void;
  /** Visages sûrs de l'image entière et leurs repères, dès la détection : tracé du scan, avant les empreintes (LAST-1732). */
  spotted?(faces: FaceSpot[]): void;
  /** Visages trouvés dans l'image, avant la comparaison au casting (cadres de balayage à l'écran). */
  found?(faces: FaceFound[]): void;
  /** Arrête l'analyse (Fermer, reprise, délai dépassé) : la promesse est rejetée par WhoAborted. */
  signal?: AbortSignal;
}

/** Acteurs proposés pour les visages incertains, du plus ressemblant au moins ressemblant, sans doublon. */
export function peopleToRefine(matches: FaceMatch[], max = MAX_EXTRA_PEOPLE): CastPerson[] {
  const out: CastPerson[] = [];
  const seen = new Set<string>();
  // Visages sans nom, ou au nom seulement probable : d'autres photos peuvent confirmer ou corriger.
  const unsure = matches.filter((m) => !m.person || m.likely);
  for (let rank = 0; rank < 3; rank++) {
    for (const m of unsure) {
      const c = m.candidates[rank];
      if (c && !seen.has(String(c.person.id))) { seen.add(String(c.person.id)); out.push(c.person); }
    }
  }
  return out.slice(0, max);
}

export async function identify(frame: HTMLCanvasElement, cast: CastPerson[], opts: IdentifyOptions = {}): Promise<Identified> {
  const { signal } = opts;
  opts.progress?.('faces');
  const found = await facesIn(frame, signal, opts.spotted);
  if (!found.length) return { found, matches: [] };
  opts.found?.(found);
  const total = cast.length;
  const step = (d: number, person?: CastPerson) => opts.progress?.('cast', d, total, person);
  let refs = await castPrints(cast.slice(0, PRIMARY), (d, _t, person) => step(d, person), signal);
  let matches = matchFaces(found, refs);
  if (total > PRIMARY && matches.some((m) => !m.person || m.likely)) {
    refs = refs.concat(await castPrints(cast.slice(PRIMARY), (d, _t, person) => step(PRIMARY + d, person), signal));
    matches = matchFaces(found, refs);
  }
  const more = opts.morePhotos;
  const toRefine = more ? peopleToRefine(matches) : [];
  if (!more || !toRefine.length) return remember({ found, matches });
  opts.progress?.('refine');
  const extra = await Promise.all(toRefine.map((person) => more(person).then((m) => ({ ...person, photos: m.photos, stills: m.stills }), () => person)));
  const refined = await castPrints(extra.filter((p) => (p.photos && p.photos.length) || (p.stills && p.stills.length)), undefined, signal);
  // Mêmes personnes (même objet) qu'à la première passe, avec toutes leurs empreintes.
  const byId = new Map<string, CastRef>(refined.map((r) => [String(r.person.id), r]));
  const merged = refs.map((r) => {
    const x = byId.get(String(r.person.id));
    return x ? { person: r.person, descriptors: [...r.descriptors, ...x.descriptors] } : r;
  });
  matches = matchFaces(found, merged);
  return remember({ found, matches });
}

/** Les visages nommés avec certitude servent de référence pour les pauses suivantes de cette lecture (mémoire seulement). */
function remember(r: Identified): Identified {
  for (const m of r.matches) if (m.person && !m.likely) learn(m.person.id, m.prints);
  return r;
}
