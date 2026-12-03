/*
 * Morphing du portrait dans le visage de l'image (LAST-1732) : le portrait TMDB de l'acteur est recalé sur le visage de la
 * vidéo par ses repères (centres des yeux, bout du nez, coins de la bouche), puis découpé en ovale doux autour du visage.
 * Une similitude (rotation, échelle, translation) suffit à superposer les traits ; elle se joue en transform CSS, sans WebGL.
 * Rien n'est gardé : ces repères vivent en mémoire le temps de la lecture, comme les empreintes.
 */

type Pt = { x: number; y: number };

/** Repères utiles d'un visage : cinq points pour l'alignement, et l'ovale du visage pour la découpe. */
export interface FaceShape {
  /** Œil gauche, œil droit, bout du nez, coin gauche et coin droit de la bouche. */
  pts: [number, number][];
  /** Ovale intérieur du visage (centre et demi-axes) : joues, haut du front et menton, sans cheveux ni oreilles. */
  oval: { cx: number; cy: number; rx: number; ry: number };
  /** Luminosité moyenne du cœur du visage (0 à 255), quand elle a pu être lue. */
  luma?: number;
}

/**
 * Maillage du tracé de scan (LAST-1732) : arêtes entre les 68 repères, triangulation de Delaunay d'un visage de face,
 * reprise telle quelle pour tous les visages (les mêmes repères se suivent dans le même ordre).
 */
export const MESH = '0-1 0-17 0-36 1-2 1-36 1-41 2-3 2-29 2-31 2-40 2-41 3-4 3-31 4-5 4-31 4-48 5-6 5-48 6-7 6-48 6-59 7-8 7-57 7-58 7-59 8-9 8-56 8-57 9-10 9-55 9-56 10-11 10-54 10-55 11-12 11-54 12-13 12-54 13-14 13-35 13-54 14-15 14-35 14-46 15-16 15-45 15-46 16-26 16-45 17-18 17-36 18-19 18-36 18-37 19-20 19-24 19-37 20-21 20-22 20-23 20-24 20-37 20-38 21-22 21-27 21-38 21-39 22-23 22-27 22-42 22-43 23-24 23-43 23-44 24-25 24-44 25-26 25-44 26-44 26-45 27-28 27-39 27-42 28-29 28-39 28-40 28-42 28-47 29-30 29-31 29-35 29-40 29-47 30-31 30-32 30-33 30-34 30-35 31-32 31-48 31-49 32-33 32-49 32-50 33-34 33-50 33-51 33-52 34-35 34-52 35-46 35-47 35-52 35-53 35-54 35-64 36-37 36-41 37-38 37-41 38-39 38-40 38-41 39-40 40-41 42-43 42-47 43-44 43-46 43-47 44-45 44-46 45-46 46-47 48-49 48-59 48-60 49-50 49-59 49-60 49-61 50-51 50-61 51-52 51-61 51-62 52-53 52-62 52-63 53-55 53-63 53-64 53-65 54-55 54-64 55-56 55-64 55-65 56-57 56-65 56-66 57-58 57-66 58-59 58-66 58-67 59-60 59-61 59-67 61-62 61-67 62-63 62-66 62-67 63-65 63-66 65-66 66-67'.split(' ').map((e) => e.split('-').map(Number) as [number, number]);

/** Traits dessinés par-dessus le maillage : contour, sourcils, arête et base du nez, yeux, lèvres (fermés ou non). */
export const FEATURES: [number, number, boolean][] = [[0, 16, false], [17, 21, false], [22, 26, false], [27, 30, false], [31, 35, false], [36, 41, true], [42, 47, true], [48, 59, true], [60, 67, true]];

const mean = (ps: Pt[]): [number, number] => [ps.reduce((s, p) => s + p.x, 0) / ps.length, ps.reduce((s, p) => s + p.y, 0) / ps.length];

/** Forme d'un visage à partir de ses 68 repères (modèle dlib), décalée de (dx, dy) dans l'image entière. */
export function shapeOf(positions: Pt[], dx = 0, dy = 0): FaceShape | null {
  if (positions.length < 68) return null;
  const p = positions.map((q) => ({ x: q.x + dx, y: q.y + dy }));
  const pts: [number, number][] = [mean(p.slice(36, 42)), mean(p.slice(42, 48)), [p[30].x, p[30].y], [p[48].x, p[48].y], [p[54].x, p[54].y]];
  // Mâchoire (0 à 16) et sourcils (17 à 26). L'ovale reste dans les joues et ne monte qu'un peu au-dessus des sourcils :
  // plus large ou plus haut, il emporte les cheveux et les oreilles du portrait, qui n'ont rien à faire sur l'autre visage.
  const outline = p.slice(0, 27);
  const xs = outline.map((q) => q.x);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const brow = Math.min(...p.slice(17, 27).map((q) => q.y));
  const chin = p[8].y;
  const top = brow - (chin - brow) * 0.15;
  return { pts, oval: { cx: (minX + maxX) / 2, cy: (top + chin) / 2, rx: (maxX - minX) * 0.42, ry: (chin - top) / 2 } };
}

/** Similitude qui envoie `src` sur `dst` au sens des moindres carrés : x' = a·x − b·y + tx, y' = b·x + a·y + ty. */
export function similarity(src: [number, number][], dst: [number, number][]): { a: number; b: number; tx: number; ty: number } {
  const n = Math.min(src.length, dst.length);
  let sx = 0, sy = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { sx += src[i][0]; sy += src[i][1]; dx += dst[i][0]; dy += dst[i][1]; }
  sx /= n; sy /= n; dx /= n; dy /= n;
  let nr = 0, ni = 0, den = 0;
  for (let i = 0; i < n; i++) {
    const ux = src[i][0] - sx, uy = src[i][1] - sy, vx = dst[i][0] - dx, vy = dst[i][1] - dy;
    nr += ux * vx + uy * vy;
    ni += ux * vy - uy * vx;
    den += ux * ux + uy * uy;
  }
  const a = den ? nr / den : 1;
  const b = den ? ni / den : 0;
  return { a, b, tx: dx - (a * sx - b * sy), ty: dy - (b * sx + a * sy) };
}

/** Passage des coordonnées de l'image source à l'élément affiché (même règle que boxOnScreen) : échelle et décalage. */
export function screenScale(src: { width: number; height: number }, el: { width: number; height: number }, fit: string): { sx: number; sy: number; ox: number; oy: number } {
  let sx = el.width / src.width;
  let sy = el.height / src.height;
  if (fit === 'contain' || fit === 'cover') {
    const s = fit === 'contain' ? Math.min(sx, sy) : Math.max(sx, sy);
    sx = s;
    sy = s;
  }
  return { sx, sy, ox: (el.width - src.width * sx) / 2, oy: (el.height - src.height * sy) / 2 };
}

/** Forme d'un visage de l'image source, ramenée à l'écran. */
export function shapeOnScreen(shape: FaceShape, src: { width: number; height: number }, el: { width: number; height: number }, fit: string): FaceShape {
  const { sx, sy, ox, oy } = screenScale(src, el, fit);
  return {
    pts: shape.pts.map(([x, y]) => [ox + x * sx, oy + y * sy]),
    oval: { cx: ox + shape.oval.cx * sx, cy: oy + shape.oval.cy * sy, rx: shape.oval.rx * sx, ry: shape.oval.ry * sy },
  };
}
