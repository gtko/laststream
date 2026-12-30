interface Spotted { detection: { score: number; box: { x: number; y: number; width: number; height: number; area: number } } }

interface TurnDeps<F extends Spotted> {
  detect(c: HTMLCanvasElement): Promise<F[]>;
  print(c: HTMLCanvasElement, f: F): Promise<Float32Array>;
  breathe(): Promise<void>;
}

const TURN_MARGIN = 0.45;
const MIN_CROP_PX = 36;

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
