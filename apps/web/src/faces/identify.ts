import { castPrints, facesIn, learn } from './recognize';
import { matchFaces, type CastPerson, type CastRef, type FaceFound, type FaceMatch, type FaceSpot } from './match';

const MAX_EXTRA_PEOPLE = 8;
const PRIMARY = 12;

export interface Identified { found: FaceFound[]; matches: FaceMatch[] }

export interface IdentifyOptions {
  morePhotos?(person: CastPerson): Promise<{ photos: string[]; stills?: string[] }>;
  progress?(step: 'faces' | 'cast' | 'refine', done?: number, total?: number, person?: CastPerson): void;
  spotted?(faces: FaceSpot[]): void;
  found?(faces: FaceFound[]): void;
  signal?: AbortSignal;
}

export function peopleToRefine(matches: FaceMatch[], max = MAX_EXTRA_PEOPLE): CastPerson[] {
  const out: CastPerson[] = [];
  const seen = new Set<string>();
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
  const byId = new Map<string, CastRef>(refined.map((r) => [String(r.person.id), r]));
  const merged = refs.map((r) => {
    const x = byId.get(String(r.person.id));
    return x ? { person: r.person, descriptors: [...r.descriptors, ...x.descriptors] } : r;
  });
  matches = matchFaces(found, merged);
  return remember({ found, matches });
}

function remember(r: Identified): Identified {
  for (const m of r.matches) if (m.person && !m.likely) learn(m.person.id, m.prints);
  return r;
}
