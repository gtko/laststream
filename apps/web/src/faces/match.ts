/*
 * « Qui est à l'écran ? » (LAST-1692) : rapprochement des visages d'une image avec le casting connu du titre.
 *
 * On ne cherche pas qui est une personne parmi tout le monde, seulement lequel des acteurs du casting TMDB lui ressemble le
 * plus : un ensemble fermé d'une quinzaine de personnes. Un nom n'est donné que si l'acteur le plus proche est assez proche
 * (MAX_DISTANCE) et nettement devant le suivant (MIN_MARGIN) ; sinon le visage reste « non identifié » et l'interface
 * propose les acteurs qui lui ressemblent le plus. Rien ici ne garde quoi que ce soit : ce module ne fait que des calculs sur ce qu'on lui passe.
 */

import { pointAt, val as v } from './num';

export interface FaceBox { x: number; y: number; width: number; height: number }

/**
 * Personne du casting : `photo` et `photos`, ses portraits TMDB ; `stills`, des images tirées du titre lui-même où elle est
 * identifiée (même maquillage, même lumière que le film), sur lesquelles il peut y avoir d'autres visages.
 */
export interface CastPerson {
  id: number | string; name: string; role: string; photo?: string; photos?: string[]; stills?: string[];
  /**
   * Personnage dessiné ou numérique (LAST-1719, voir characters.ts) : `name` est alors le nom du personnage, `role` dit qui
   * lui prête sa voix ou son jeu, `id` reste celui du comédien (filmographie) ; `charKey`, sa clé parmi les personnages.
   */
  charKey?: string;
}

/** Acteur du casting et empreintes calculées sur sa ou ses photos (en mémoire seulement, le temps de la lecture). */
export interface CastRef { person: CastPerson; descriptors: Float32Array[] }

/**
 * Visage trouvé : son empreinte, et d'autres prises du même visage (image d'origine sans correction des niveaux…).
 * `profile` : vu nettement de profil (voir isProfile). `score` : confiance du détecteur (0 à 1).
 */
export interface FaceFound { box: FaceBox; descriptor: Float32Array; alt?: Float32Array[]; profile?: boolean; score?: number }

/** Visage repéré à la pause, avant toute comparaison : son cadre et ses 68 repères, pour le tracé du scan (LAST-1732). */
export interface FaceSpot { box: FaceBox; points: [number, number][] }

/** Acteur du casting qui ressemble à un visage : distance d'empreinte et ressemblance affichée (0 à 100). */
export interface Candidate { person: CastPerson; distance: number; likeness: number }

/**
 * Visage de l'image : `person` quand on est sûr ou presque, sinon null ; `likely` quand ce nom est le plus ressemblant, nettement
 * devant les autres, sans atteindre la certitude (l'interface affiche alors son score) ; `candidates`, les acteurs les plus
 * ressemblants (3 au plus), pour laisser choisir quand le visage est maquillé, de profil ou dans l'ombre.
 */
export interface FaceMatch { box: FaceBox; person: CastPerson | null; likely: boolean; distance: number; candidates: Candidate[]; prints: Float32Array[]; profile?: boolean;
  /** Tête comparée aux personnages dessinés ou numériques (characters.ts) : `prints` sont alors des empreintes DINOv2. */
  char?: boolean }

/**
 * Le nez est presque au bord du visage : de chaque côté, distance du bout du nez (repère 30) au coin extérieur de l'œil
 * (36 et 45). De face, elles sont égales ; de trois-quarts, l'une fait entre le dixième et la moitié de l'autre ; de profil
 * franc, le nez touche le coin de l'œil ou le dépasse. Les modèles (dlib, SFace) sont entraînés sur des visages de face :
 * de profil franc, leurs ressemblances ne veulent rien dire, on ne propose donc aucun nom (LAST-1714). Les trois-quarts,
 * eux, se reconnaissent : seuil abaissé de 0,25 à 0,1 après un faux « De profil » sur The Acolyte (LAST-1721).
 */
const PROFILE_RATIO = 0.1;
/**
 * Confiance du détecteur en dessous de laquelle un visage sans nom n'est pas montré : sur Maman, j'ai raté l'avion, un
 * bouquet de la tapisserie passait pour un visage « non identifié » (LAST-1732). Un acteur reconnu, lui, reste affiché.
 * Pas plus haut : sur la même image, le visage de John Heard, de face et net, n'obtient que 0,57.
 */
export const UNNAMED_MIN_SCORE = 0.5;

/**
 * Les repères décrivent-ils un vrai visage ? Le modèle de repères dessine toujours un visage, même sur un motif : on
 * vérifie que les yeux sont au-dessus du nez, le nez au-dessus de la bouche, la bouche au-dessus du menton, et que les
 * proportions (écart des yeux, largeur de la bouche, hauteur du visage) restent humaines, profils compris.
 */
export function plausibleFace(points: { x: number; y: number }[], box: FaceBox): boolean {
  if (points.length < 68) return false;
  const mean = (a: number, b: number) => {
    let x = 0, y = 0;
    for (let i = a; i < b; i++) { const p = pointAt(points, i); x += p.x; y += p.y; }
    return { x: x / (b - a), y: y / (b - a) };
  };
  const eyeL = mean(36, 42), eyeR = mean(42, 48), nose = pointAt(points, 30), chin = pointAt(points, 8);
  const mouth = mean(48, 60);
  const eyes = Math.hypot(eyeR.x - eyeL.x, eyeR.y - eyeL.y);
  if (eyes < box.width * 0.12 || eyes > box.width * 0.8) return false;
  const eyeY = (eyeL.y + eyeR.y) / 2;
  // Ordre de haut en bas, avec un peu de marge pour une tête penchée.
  if (!(eyeY < nose.y && nose.y < mouth.y + eyes * 0.1 && mouth.y < chin.y)) return false;
  const height = chin.y - eyeY;
  if (height < eyes * 0.7 || height > eyes * 2.8) return false;
  const m0 = pointAt(points, 48), m1 = pointAt(points, 54);
  const mouthW = Math.hypot(m1.x - m0.x, m1.y - m0.y);
  return mouthW > eyes * 0.3 && mouthW < eyes * 1.6;
}

/** Nez sorti de l'intervalle des yeux d'au moins cette part de l'écart entre les yeux : profil franc. */
const PROFILE_OUTSIDE = 0.1;

export function isProfile(points: { x: number; y: number }[]): boolean {
  if (points.length < 46) return false;
  const nose = pointAt(points, 30).x;
  const left = pointAt(points, 36).x;
  const right = pointAt(points, 45).x;
  const a = Math.abs(nose - left);
  const b = Math.abs(right - nose);
  const big = Math.max(a, b);
  // Nez nettement hors de l'intervalle des yeux : profil franc.
  const lo = Math.min(left, right);
  const hi = Math.max(left, right);
  const margin = (hi - lo) * PROFILE_OUTSIDE;
  if (nose < lo - margin || nose > hi + margin) return true;
  return big > 0 && Math.min(a, b) / big < PROFILE_RATIO;
}

/** Distance euclidienne maximale (empreintes à 128 dimensions du modèle dlib) pour nommer quelqu'un. */
export const MAX_DISTANCE = 0.55;
/** Avance minimale de l'acteur le plus proche sur le suivant : en dessous, c'est ambigu, on ne nomme personne. */
const MIN_MARGIN = 0.1;
/** Un peu plus loin, mais très nettement devant le suivant : on nomme aussi (photo TMDB ancienne, lumière différente). */
const LOOSE_DISTANCE = 0.6;
const LOOSE_MARGIN = 0.15;
/** Au-delà, l'acteur ne ressemble pas assez pour être proposé. */
const CANDIDATE_DISTANCE = 0.78;
/**
 * Sans certitude, on annonce quand même le plus ressemblant s'il l'est assez (55 % de ressemblance) et nettement plus que le
 * suivant (12 points) : nom affiché avec son score. Sinon (candidats proches ou tous faibles), non identifié. Sous 55 %,
 * 12 points d'avance ne suffisent pas : sur Street Fighter, Ryu les échange avec un autre acteur à 48 %.
 */
const LIKELY_DISTANCE = 0.58;
const LIKELY_MARGIN = 0.048;
const MAX_CANDIDATES = 3;

/** Ressemblance affichée : 100 % à 0,4 de distance (même personne, photo proche), 0 % à 0,8. Repère, pas une probabilité. */
export function likeness(d: number): number {
  return Math.round(Math.min(Math.max((0.8 - d) / 0.4, 0), 1) * 100);
}

/** Longueur d'une empreinte dlib ; une empreinte de 256 valeurs porte dlib puis SFace (voir recognize.ts). */
const DLIB = 128;

function l2(a: ArrayLike<number>, b: ArrayLike<number>, n: number): number {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const d = v(a, i) - v(b, i);
    s += d * d;
  }
  return Math.sqrt(s);
}

/**
 * Distance entre deux empreintes, à l'échelle de dlib (même personne en dessous de 0,6 environ). Quand les deux portent
 * aussi l'empreinte SFace, c'est la moyenne des deux avis (SFace ramené à la même échelle) : mesurée, elle sépare mieux les
 * personnes sans déplacer la distance entre personnes différentes, donc les seuils ci-dessus restent valables.
 */
export function distance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length === 2 * DLIB && b.length === 2 * DLIB) {
    let dot = 0;
    for (let i = DLIB; i < 2 * DLIB; i++) dot += v(a, i) * v(b, i);
    return (l2(a, b, DLIB) + 0.942 * (1 - dot)) / 2;
  }
  return l2(a, b, Math.min(a.length, b.length, DLIB));
}

/** Distance d'un visage à un acteur : la plus petite entre ses prises et les photos de l'acteur (angles, âges différents). */
function distanceTo(face: Float32Array[], ref: CastRef): number {
  let best = Infinity;
  for (const f of face) for (const d of ref.descriptors) best = Math.min(best, distance(f, d));
  return best;
}

/**
 * Nomme les visages trouvés : chaque visage reçoit l'acteur le plus proche s'il est sûr, et un acteur ne nomme qu'un visage
 * (le plus proche) ; les autres restent sans nom. Résultat trié de gauche à droite, comme on lit l'image.
 */
export function matchFaces(faces: FaceFound[], refs: CastRef[]): FaceMatch[] {
  const usable = refs.filter((r) => r.descriptors.length > 0);
  const weak = new Set<FaceMatch>();
  const out: FaceMatch[] = faces.map((f) => {
    const prints = [f.descriptor, ...(f.alt || [])];
    const ranked = usable.map((r) => ({ r, d: distanceTo(prints, r) })).sort((a, b) => a.d - b.d);
    const first = ranked[0];
    const second = ranked[1];
    const gap = first && second ? second.d - first.d : Infinity;
    const sure = !!first && ((first.d <= MAX_DISTANCE && gap >= MIN_MARGIN) || (!!second && first.d <= LOOSE_DISTANCE && gap >= LOOSE_MARGIN));
    // De profil : seul un nom sûr passe (visage déjà vu de ce côté dans la lecture) ; ni nom probable ni ressemblants.
    const likely = !f.profile && !sure && !!first && !!second && first.d <= LIKELY_DISTANCE && gap >= LIKELY_MARGIN;
    const candidates = f.profile ? [] : ranked.filter((x) => x.d <= CANDIDATE_DISTANCE).slice(0, MAX_CANDIDATES)
      .map((x) => ({ person: x.r.person, distance: x.d, likeness: likeness(x.d) }));
    const m: FaceMatch = { box: f.box, person: sure || likely ? first.r.person : null, likely, distance: first ? first.d : Infinity, candidates, prints };
    if (f.profile) m.profile = true;
    if (f.score !== undefined && f.score < UNNAMED_MIN_SCORE) weak.add(m);
    return m;
  });
  // Un même acteur sur deux visages : seul le plus proche le garde (un nom sûr passe avant un nom probable).
  const byPerson = new Map<CastPerson, FaceMatch>();
  for (const m of out) {
    if (!m.person) continue;
    const prev = byPerson.get(m.person);
    if (!prev) { byPerson.set(m.person, m); continue; }
    const prevFirst = prev.likely === m.likely ? prev.distance <= m.distance : !prev.likely;
    const loser = prevFirst ? m : prev;
    if (loser === prev) byPerson.set(m.person, m);
    loser.person = null;
    loser.likely = false;
  }
  // Détection hésitante que personne du casting n'explique : motif du décor plutôt que visage (tapisserie, LAST-1732).
  return out.filter((m) => m.person || !weak.has(m)).sort((a, b) => a.box.x - b.box.x);
}

/**
 * Tuiles carrées qui couvrent l'image en se chevauchant (LAST-1717). Le détecteur réduit son entrée à 512 pixels : sur un
 * plan large en 1920, un visage de 60 pixels n'en fait plus que 16 et passe inaperçu. Découpée en tuiles de 640, l'image
 * garde ses petits visages à une taille que le détecteur voit.
 */
export function tiles(width: number, height: number, size = 640, overlap = 0.25): FaceBox[] {
  if (width <= size * 1.2 && height <= size * 1.2) return [];
  const step = size * (1 - overlap);
  const along = (len: number) => {
    if (len <= size) return [0];
    const n = Math.ceil((len - size) / step) + 1;
    return Array.from({ length: n }, (_, i) => Math.round(i * (len - size) / (n - 1)));
  };
  const w = Math.min(size, width);
  const h = Math.min(size, height);
  const out: FaceBox[] = [];
  for (const y of along(height)) for (const x of along(width)) out.push({ x, y, width: w, height: h });
  return out;
}

/** Part commune de deux cadres, rapportée au plus petit : au-delà de 0,5, c'est le même visage vu deux fois. */
export function overlapRatio(a: FaceBox, b: FaceBox): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.min(a.width * a.height, b.width * b.height);
}

/** Photo TMDB du casting en plus grand (h632) : le visage y est assez net pour une empreinte fiable. */
export function largerPhoto(url: string): string {
  return url.replace(/\/t\/p\/w\d+\//, '/t/p/h632/');
}

/**
 * Place d'un cadre de l'image source sur l'élément vidéo affiché, selon `object-fit` (bandes noires de `contain`,
 * débord de `cover`, étirement de `fill`). Coordonnées en pixels CSS, relatives au coin de l'élément.
 */
export function boxOnScreen(box: FaceBox, src: { width: number; height: number }, el: { width: number; height: number }, fit: string): FaceBox {
  if (!src.width || !src.height) return { x: 0, y: 0, width: 0, height: 0 };
  const { sx, sy, ox, oy } = screenScale(src, el, fit);
  return { x: ox + box.x * sx, y: oy + box.y * sy, width: box.width * sx, height: box.height * sy };
}

/** Passage des coordonnées de l'image source à l'élément affiché (object-fit contain, cover ou fill) : échelle et décalage. */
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
