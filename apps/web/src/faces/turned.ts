// Têtes à l'envers (personnage suspendu, allongé tête en bas) : empreinte prise sur le visage retourné d'un demi-tour.

/** Visage repéré, réduit à ce que ce module lit : score et cadre de la détection. */
interface Spotted { detection: { score: number; box: { x: number; y: number; width: number; height: number; area: number } } }

interface TurnDeps<F extends Spotted> {
  /** Visages plausibles d'une image (détection + repères, faux visages écartés). */
  detect(c: HTMLCanvasElement): Promise<F[]>;
  /** Empreinte d'un visage repéré sur cette image. */
  print(c: HTMLCanvasElement, f: F): Promise<Float32Array>;
  /** Rend la main au navigateur entre deux calculs. */
  breathe(): Promise<void>;
}

/** Marge autour du visage pour le recadrage : le détecteur a besoin d'un peu de tête et de cou autour. */
const TURN_MARGIN = 0.45;
/** Recadrage plus petit que ça : pas d'empreinte fiable, on ne cherche pas. */
const MIN_CROP_PX = 36;

/** Visage le plus grand d'un recadrage, droit ou retourné d'un demi-tour (null si aucun). */
async function bestFaceIn<F extends Spotted>(src: HTMLCanvasElement, r: { x: number; y: number; w: number; h: number }, turned: boolean, deps: TurnDeps<F>): Promise<{ c: HTMLCanvasElement; f: F } | null> {
  const c = document.createElement('canvas');
  c.width = r.w;
  c.height = r.h;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  if (turned) {
    ctx.translate(r.w, r.h);
    ctx.rotate(Math.PI);
  }
  ctx.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
  const f = (await deps.detect(c)).sort((p, q) => q.detection.box.area - p.detection.box.area)[0];
  return f ? { c, f } : null;
}

/**
 * face-api trouve une tête à l'envers, mais pose ses 68 repères comme sur un visage droit : l'empreinte ne ressemble à
 * personne (distance 0,5 à 0,8 au même visage droit, banc face-api). Le visage est recadré et cherché droit puis retourné :
 * s'il est plus net retourné, c'est une tête à l'envers et l'empreinte du visage retourné est rendue (distance 0,04 à
 * 0,16 au visage droit). Sur un visage droit, la version retournée est toujours moins nette (banc : 35 visages, aucune
 * exception) : rien n'est rendu, donc pas de faux rapprochement (les empreintes retournées de visages droits tombent à
 * 0,49-0,56 d'autres personnes). Coût : deux détections sur un petit recadrage par visage.
 */
export async function upsideDownPrint<F extends Spotted>(src: HTMLCanvasElement, face: F, deps: TurnDeps<F>): Promise<Float32Array | null> {
  const b = face.detection.box;
  const mx = b.width * TURN_MARGIN, my = b.height * TURN_MARGIN;
  const x = Math.max(0, Math.floor(b.x - mx)), y = Math.max(0, Math.floor(b.y - my));
  const r = { x, y, w: Math.min(src.width, Math.ceil(b.x + b.width + mx)) - x, h: Math.min(src.height, Math.ceil(b.y + b.height + my)) - y };
  if (r.w < MIN_CROP_PX || r.h < MIN_CROP_PX) return null;
  const turned = await bestFaceIn(src, r, true, deps);
  if (!turned) return null;
  const straight = await bestFaceIn(src, r, false, deps);
  if (straight && straight.f.detection.score >= turned.f.detection.score) return null;
  await deps.breathe();
  return deps.print(turned.c, turned.f);
}
