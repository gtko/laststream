/*
 * Moteur de « Qui est à l'écran ? » (LAST-1692), chargé seulement au premier usage : face-api (licence MIT) et les poids
 * de ses modèles (détection SSD MobileNet et Tiny, 68 repères, empreintes dlib ResNet), environ 13 Mo mis en cache par le
 * navigateur, et le second avis SFace (sface.ts, ~10 Mo plus ONNX Runtime). Rien n'est à la charge du démarrage de l'app.
 *
 * Données biométriques (RGPD, art. 9) : tout se passe sur l'appareil, sur demande explicite, image par image. Les empreintes
 * des photos du casting restent en mémoire le temps de la lecture et sont oubliées à la fermeture du lecteur (forget) ;
 * l'image analysée n'est ni gardée ni envoyée, et aucune empreinte ne part dans les journaux ou les rapports d'erreur.
 */
import * as faceapi from '@vladmandic/face-api';
import ssdBin from '@vladmandic/face-api/model/ssd_mobilenetv1_model.bin?url';
import ssdManifest from '@vladmandic/face-api/model/ssd_mobilenetv1_model-weights_manifest.json?url';
import landmarksBin from '@vladmandic/face-api/model/face_landmark_68_model.bin?url';
import landmarksManifest from '@vladmandic/face-api/model/face_landmark_68_model-weights_manifest.json?url';
import recognitionBin from '@vladmandic/face-api/model/face_recognition_model.bin?url';
import recognitionManifest from '@vladmandic/face-api/model/face_recognition_model-weights_manifest.json?url';
import tinyBin from '@vladmandic/face-api/model/tiny_face_detector_model.bin?url';
import tinyManifest from '@vladmandic/face-api/model/tiny_face_detector_model-weights_manifest.json?url';
import { autoLevels } from './levels';
import { prepareSface, sfacePrint } from './sface';
import { distance, isProfile, largerPhoto, overlapRatio, plausibleFace, tiles, UNNAMED_MIN_SCORE, type CastPerson, type CastRef, type FaceFound, type FaceSpot } from './match';
import { netFetch } from './net';

/** Visage trop petit dans l'image (pixels) : empreinte peu fiable, on l'ignore. */
const MIN_FACE_PX = 36;
/**
 * Image analysée ramenée à cette largeur au plus : les petits visages des plans larges restent assez grands pour une
 * empreinte (la détection, elle, passe par des tuiles), sans payer une image 4K.
 */
const MAX_FRAME_WIDTH = 1920;
/** Au-delà de ce nombre de visages trouvés sur l'image entière, on ne cherche pas les petits visages par tuiles. */
const TILE_UNTIL = 4;

/**
 * Seuil du détecteur : 0,35 plutôt que 0,5 (visages de trois-quarts, maquillés ou dans l'ombre). Les faux visages qu'il
 * laisse passer ne ressemblent à aucun acteur : ils restent « non identifiés », sans nom inventé.
 */
const detector = () => new faceapi.SsdMobilenetv1Options({ minConfidence: 0.35, maxResults: 12 });
/**
 * Seuil plus strict sur les tuiles (plans larges) : vu de près, un motif du décor ressemble vite à un petit visage
 * (tapisserie de Maman, j'ai raté l'avion, LAST-1732).
 */
const tileDetector = () => new faceapi.SsdMobilenetv1Options({ minConfidence: 0.6, maxResults: 12 });
/** Second détecteur, plus léger, quand le premier ne trouve rien (il voit mieux certains visages maquillés). */
const fallbackDetector = () => new faceapi.TinyFaceDetectorOptions({ inputSize: 608, scoreThreshold: 0.5 });
/** Photos par acteur au plus (profil TMDB + autres profils) : plus d'angles, au prix d'un calcul plus long. */
const MAX_PHOTOS = 6;
/** Images du titre par acteur au plus (voir stillPrints). */
const MAX_STILLS = 3;
/** Sur une image du titre, le visage retenu doit ressembler aux portraits de l'acteur au moins à ce point… */
const STILL_DISTANCE = 0.68;
/** … et nettement plus que les autres visages de l'image (sinon on ne sait pas lequel c'est : on n'en garde aucun). */
const STILL_MARGIN = 0.06;
/** Visages confirmés retenus par acteur pendant la lecture (voir learn). */
const MAX_LEARNED = 6;
/** Acteurs dont les photos sont téléchargées d'avance pendant le calcul des empreintes du précédent. */
const PREFETCH = 4;
/** Pause entre deux acteurs pendant le calcul en arrière-plan (lecture en cours) : la vidéo et l'interface passent avant. */
const WARM_GAP_MS = 250;

/**
 * Le calcul (détection, empreintes) passe par une seule file, une étape à la fois, et rend la main au navigateur avant
 * chaque étape : l'interface et la lecture restent réactives (Fermer, Espace, reprise) même pendant un gros casting.
 * Lancer les 40 acteurs d'un coup figeait la page plusieurs secondes : chaque lecture synchrone du GPU attendait tout
 * le travail en file (LAST-1709).
 */
let lane: Promise<unknown> = Promise.resolve();

/** Rend la main au navigateur (évènements, rendu) avant de continuer. */
export function breathe(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function inLane<T>(job: () => Promise<T>): Promise<T> {
  const run = lane.then(breathe).then(job);
  lane = run.catch(() => undefined);
  return run;
}

/** Analyse arrêtée (Fermer, reprise, délai dépassé). */
export class WhoAborted extends Error {
  constructor() { super('who-aborted'); }
}

function check(signal?: AbortSignal): void {
  if (signal && signal.aborted) throw new WhoAborted();
}

/** Génération des empreintes : forget() la change, et un calcul lancé avant n'écrit plus rien. */
let epoch = 0;

interface ManifestGroup { weights: Parameters<typeof faceapi.tf.io.decodeWeights>[1] }

async function loadNet(net: { loadFromWeightMap(m: faceapi.tf.NamedTensorMap): void }, binUrl: string, manifestUrl: string): Promise<void> {
  const [bin, manifest] = await Promise.all([
    netFetch(binUrl).then((r) => { if (!r.ok) throw new Error('model-http-' + r.status); return r.arrayBuffer(); }),
    netFetch(manifestUrl).then((r) => r.json() as Promise<ManifestGroup[]>),
  ]);
  net.loadFromWeightMap(faceapi.tf.io.decodeWeights(bin, manifest.flatMap((g) => g.weights)));
}

let ready: Promise<void> | null = null;

/** Charge les modèles une fois pour toutes (ce ne sont pas des données personnelles : on les garde). */
export function prepare(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      // Moteur de calcul (WebGL, sinon processeur) choisi par TensorFlow.js ; « ready » manque à ses types.
      await (faceapi.tf as unknown as { ready(): Promise<void> }).ready();
      await Promise.all([
        loadNet(faceapi.nets.ssdMobilenetv1, ssdBin, ssdManifest),
        loadNet(faceapi.nets.faceLandmark68Net, landmarksBin, landmarksManifest),
        loadNet(faceapi.nets.faceRecognitionNet, recognitionBin, recognitionManifest),
        loadNet(faceapi.nets.tinyFaceDetector, tinyBin, tinyManifest),
        // Second avis : s'il ne se charge pas (WebAssembly refusé…), la reconnaissance marche avec dlib seul.
        prepareSface().then(() => { sfaceOn = true; }, () => { sfaceOn = false; }),
      ]);
      await warmUp();
    })();
    ready.catch(() => { ready = null; });
  }
  return ready;
}

/**
 * Premier passage de chaque réseau sur une image vide : WebGL compile alors ses programmes, ce qui bloque la page un
 * moment. Fait au chargement (pendant la lecture), pas à la première pause.
 */
async function warmUp(): Promise<void> {
  const blank = (size: number) => {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    return c;
  };
  try {
    await breathe();
    await faceapi.detectAllFaces(blank(320), detector());
    await breathe();
    await faceapi.detectAllFaces(blank(320), fallbackDetector());
    await breathe();
    await faceapi.nets.faceLandmark68Net.detectLandmarks(blank(112));
    await breathe();
    await faceapi.computeFaceDescriptor(blank(150));
  } catch (_) {
    // Rien de grave : la compilation se fera à la première analyse.
  }
}

/** Empreintes des photos du casting, par adresse de photo : mémoire seulement, vidée par forget(). */
const photoPrints = new Map<string, Promise<Float32Array | null>>();
/** Empreintes de tous les visages d'une image du titre, par adresse : mémoire seulement, vidée par forget(). */
const stillFaces = new Map<string, Promise<Float32Array[]>>();
/** Empreintes de visages vus dans ce titre et confirmés (sûrs, ou choisis par la personne), par acteur : mémoire seulement. */
const learned = new Map<string, Float32Array[]>();

/** Visage repéré avec ses 68 repères (face-api). */
type Located = faceapi.WithFaceLandmarks<{ detection: faceapi.FaceDetection }>;

/** SFace chargé : toutes les empreintes le portent alors, photos du casting comme image du film. */
let sfaceOn = false;

function mirrored(src: HTMLCanvasElement): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  const ctx = c.getContext('2d');
  if (!ctx) return src;
  ctx.scale(-1, 1);
  ctx.drawImage(src, -src.width, 0);
  return c;
}

/**
 * Empreinte d'un visage repéré : moyenne de l'empreinte du visage aligné et de celle de son reflet. Moins sensible au côté
 * éclairé, à la mèche ou au regard de biais, sur les photos de référence comme sur l'image du film.
 */
async function printAt(input: HTMLCanvasElement | HTMLImageElement, face: Located): Promise<Float32Array> {
  const [crop] = await faceapi.extractFaces(input, [face.alignedRect]);
  const a = (await faceapi.computeFaceDescriptor(crop)) as Float32Array;
  await breathe();
  const b = (await faceapi.computeFaceDescriptor(mirrored(crop))) as Float32Array;
  const dlib = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) dlib[i] = (a[i] + b[i]) / 2;
  // Second avis SFace accolé à l'empreinte dlib (256 valeurs) ; s'il manque, dlib seul (voir match.ts, distance).
  if (!sfaceOn) return dlib;
  try {
    await breathe();
    const sf = await sfacePrint(input, face.landmarks.positions);
    const out = new Float32Array(dlib.length + sf.length);
    out.set(dlib);
    out.set(sf, dlib.length);
    return out;
  } catch (_) {
    return dlib;
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous'; // sans CORS, l'image ne serait pas lisible par le modèle
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('photo'));
    img.src = url;
  });
}

/** Photos téléchargées d'avance (voir PREFETCH), le temps d'en calculer l'empreinte. */
const images = new Map<string, Promise<HTMLImageElement>>();

function imageOf(url: string): Promise<HTMLImageElement> {
  let p = images.get(url);
  if (!p) { p = loadImage(url); images.set(url, p); p.catch(() => {}); }
  return p;
}

async function printOfPhoto(url: string): Promise<Float32Array | null> {
  try {
    const img = await imageOf(url);
    return await inLane(async () => {
      // Plusieurs visages sur la photo (rare) : on garde le plus grand, celui de l'acteur.
      const all = await faceapi.detectAllFaces(img, detector()).withFaceLandmarks();
      const main = all.sort((a, b) => b.detection.box.area - a.detection.box.area)[0];
      if (!main) return null;
      return await printAt(img, main);
    });
  } catch (_) {
    return null;
  } finally {
    images.delete(url);
  }
}

async function facesOfStill(url: string): Promise<Float32Array[]> {
  try {
    const img = await imageOf(url);
    return await inLane(async () => {
      const all = await faceapi.detectAllFaces(img, detector()).withFaceLandmarks();
      const out: Float32Array[] = [];
      for (const f of all) if (f.detection.box.width >= MIN_FACE_PX) out.push(await printAt(img, f));
      return out;
    });
  } catch (_) {
    return [];
  } finally {
    images.delete(url);
  }
}

/**
 * Images du titre où l'acteur est identifié (TMDB) : on y retient le visage qui ressemble le plus à ses portraits, s'il leur
 * ressemble assez et nettement plus que les autres visages de l'image. Il apporte le maquillage, la coiffure et la lumière
 * du film, que les portraits n'ont pas.
 */
async function stillPrints(person: CastPerson, anchors: Float32Array[]): Promise<Float32Array[]> {
  if (!anchors.length || !person.stills || !person.stills.length) return [];
  const out: Float32Array[] = [];
  for (const url of person.stills.slice(0, MAX_STILLS)) {
    let p = stillFaces.get(url);
    if (!p) { p = facesOfStill(url); stillFaces.set(url, p); }
    const ranked = (await p)
      .map((f) => ({ f, d: Math.min(...anchors.map((a) => distance(f, a))) }))
      .sort((a, b) => a.d - b.d);
    const best = ranked[0];
    if (best && best.d <= STILL_DISTANCE && (!ranked[1] || ranked[1].d - best.d >= STILL_MARGIN)) out.push(best.f);
  }
  return out;
}

function printOf(url: string): Promise<Float32Array | null> {
  let p = photoPrints.get(url);
  if (!p) {
    const at = epoch;
    p = printOfPhoto(url);
    photoPrints.set(url, p);
    // Oublié entre-temps (fermeture du lecteur) : le résultat n'est pas gardé.
    void p.then(() => { if (epoch !== at) photoPrints.delete(url); });
  }
  return p;
}

/** Photos d'un acteur à comparer : son profil, puis ses autres photos, sans doublon. */
function photosOf(person: CastPerson): string[] {
  const all = [person.photo, ...(person.photos || [])].filter((u): u is string => !!u).map(largerPhoto);
  return [...new Set(all)].slice(0, MAX_PHOTOS);
}

/** Empreintes d'un acteur déjà calculées pour ces photos et images du titre (clé : photos + images). */
const readyRefs = new Set<string>();
const readyKey = (person: CastPerson) => person.id + '|' + photosOf(person).join(',') + '|' + (person.stills || []).slice(0, MAX_STILLS).join(',');
const isReady = (person: CastPerson) => readyRefs.has(readyKey(person));

async function refOf(person: CastPerson): Promise<CastRef> {
  const at = epoch;
  const prints = (await Promise.all(photosOf(person).map(printOf))).filter((d): d is Float32Array => !!d);
  const stills = await stillPrints(person, prints);
  if (at === epoch) readyRefs.add(readyKey(person));
  return { person, descriptors: [...prints, ...stills, ...(learned.get(String(person.id)) || [])] };
}

function prefetch(people: CastPerson[]): void {
  for (const person of people) for (const url of photosOf(person)) if (!photoPrints.has(url)) imageOf(url);
}

/**
 * Empreintes du casting (photos TMDB), calculées une fois par lecture, acteur par acteur dans l'ordre du casting (les
 * premiers rôles d'abord). Un acteur sans photo exploitable n'en a aucune. `progress(fait, total)` suit le calcul ;
 * `signal` l'arrête entre deux acteurs (WhoAborted) : ce qui est déjà calculé reste pour la pause suivante.
 */
export async function castPrints(cast: CastPerson[], progress?: (done: number, total: number, person: CastPerson) => void, signal?: AbortSignal): Promise<CastRef[]> {
  await prepare();
  const out: CastRef[] = [];
  // Acteurs déjà calculés pendant la lecture d'abord (instantané) : un premier nom sort sans attendre les autres.
  const order = [...cast.filter(isReady), ...cast.filter((p) => !isReady(p))];
  for (let i = 0; i < order.length; i++) {
    check(signal);
    prefetch(order.slice(i + 1, i + 1 + PREFETCH));
    out.push(await refOf(order[i]));
    if (progress) progress(i + 1, order.length, order[i]);
  }
  check(signal);
  return out;
}

let warming = 0;

/**
 * Pendant la lecture : empreintes des portraits du casting calculées en arrière-plan, un acteur à la fois avec une pause
 * entre deux, pour que la première pause réponde tout de suite. Ce sont les photos publiques TMDB des acteurs, jamais
 * l'image du film (analysée seulement à la pause). Mémoire seulement, oubliée à la fermeture (forget). `alive()` faux :
 * on s'arrête (lecteur fermé, onglet caché).
 */
export async function warm(cast: CastPerson[], alive: () => boolean): Promise<void> {
  const id = ++warming;
  const at = epoch;
  await prepare();
  for (const person of cast) {
    if (id !== warming || at !== epoch || !alive()) return;
    if (isReady(person)) continue;
    // Portraits et images du titre où l'acteur est tagué : tout ce que la pause comparera (LAST-1721).
    await refOf(person);
    await new Promise((r) => setTimeout(r, WARM_GAP_MS));
  }
}

/** L'image de la vidéo ne peut pas être lue (source d'une autre origine sans CORS) : on bascule sur le casting complet. */
export class FrameProtectedError extends Error {
  constructor() { super('frame-protected'); }
}

/** Copie de l'image affichée, réduite au besoin. Lève FrameProtectedError si le navigateur en interdit la lecture. */
export function grabFrame(video: HTMLVideoElement): HTMLCanvasElement {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) throw new Error('no-frame');
  const scale = Math.min(1, MAX_FRAME_WIDTH / w);
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('no-canvas');
  ctx.drawImage(video, 0, 0, c.width, c.height);
  try {
    ctx.getImageData(0, 0, 1, 1);
  } catch (_) {
    throw new FrameProtectedError();
  }
  return c;
}

/** Copie de l'image aux niveaux corrigés (scènes sombres) ; l'image d'origine n'est pas modifiée. */
function leveled(frame: HTMLCanvasElement): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = frame.width;
  c.height = frame.height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return frame;
  ctx.drawImage(frame, 0, 0);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  autoLevels(img.data);
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * Visages de l'image et leurs empreintes, en coordonnées de l'image analysée. Les visages sont cherchés sur l'image aux
 * niveaux corrigés (scènes sombres) ; l'empreinte est prise sur celle-ci et sur l'image d'origine, la comparaison retient
 * la plus proche (une image bien exposée n'est pas abîmée par la correction).
 */
export async function facesIn(frame: HTMLCanvasElement, signal?: AbortSignal, spotted?: (faces: FaceSpot[]) => void): Promise<FaceFound[]> {
  await prepare();
  check(signal);
  const input = leveled(frame);
  // Visage repéré et l'image (entière ou tuile) où il l'a été, avec le décalage de cette image dans l'image entière.
  type Spot = { f: Located; src: HTMLCanvasElement; orig: HTMLCanvasElement; dx: number; dy: number };
  const spots: Spot[] = [];
  // Repères qui ne dessinent pas un visage humain (motif, objet) : écartés avant tout calcul d'empreinte (LAST-1732).
  const real = (f: Located) => plausibleFace(f.landmarks.positions, f.detection.box);
  const whole = (await inLane(async () => faceapi.detectAllFaces(input, detector()).withFaceLandmarks())).filter(real);
  for (const f of whole) spots.push({ f, src: input, orig: frame, dx: 0, dy: 0 });
  // Scan instantané (LAST-1732) : les visages sûrs de l'image entière sont tracés tout de suite, avant les tuiles et les
  // empreintes ; le nom arrive ensuite dans le cadre déjà posé.
  if (spotted) {
    const sure = whole.filter((f) => f.detection.score >= UNNAMED_MIN_SCORE).map((f) => {
      const b = f.detection.box;
      return { box: { x: b.x, y: b.y, width: b.width, height: b.height }, points: f.landmarks.positions.map((q) => [q.x, q.y] as [number, number]) };
    });
    if (sure.length) spotted(sure);
  }
  // Plan large : petits visages cherchés tuile par tuile (LAST-1717).
  if (whole.length < TILE_UNTIL) {
    for (const t of tiles(input.width, input.height)) {
      check(signal);
      const src = cropOf(input, t);
      const orig = input === frame ? src : cropOf(frame, t);
      const found = await inLane(async () => faceapi.detectAllFaces(src, tileDetector()).withFaceLandmarks());
      for (const f of found.filter(real)) spots.push({ f, src, orig, dx: t.x, dy: t.y });
    }
  }
  check(signal);
  if (!spots.length) {
    const found = await inLane(async () => faceapi.detectAllFaces(input, fallbackDetector()).withFaceLandmarks());
    for (const f of found.filter(real)) spots.push({ f, src: input, orig: frame, dx: 0, dy: 0 });
  }
  // Un visage vu sur l'image entière et sur une tuile (ou sur deux tuiles) : l'image entière d'abord (une tuile peut
  // couper un grand visage), puis la détection la plus sûre.
  const boxOf = (s: Spot) => { const b = s.f.detection.box; return { x: b.x + s.dx, y: b.y + s.dy, width: b.width, height: b.height }; };
  const kept: Spot[] = [];
  const order = [...spots].sort((a, b) => Number(a.src !== input) - Number(b.src !== input) || b.f.detection.score - a.f.detection.score);
  for (const s of order) {
    if (!kept.some((k) => overlapRatio(boxOf(k), boxOf(s)) > 0.5)) kept.push(s);
  }
  const out: FaceFound[] = [];
  for (const s of kept) {
    check(signal);
    const box = boxOf(s);
    if (box.width < MIN_FACE_PX || box.height < MIN_FACE_PX) continue;
    const descriptor = await inLane(() => printAt(s.src, s.f));
    const alt = s.orig === s.src ? [] : [await inLane(() => printAt(s.orig, s.f))];
    const turned = await inLane(() => upsideDownPrint(s.src, s.f));
    if (turned) alt.push(turned);
    const face: FaceFound = { box, descriptor, alt, score: s.f.detection.score };
    if (isProfile(s.f.landmarks.positions)) face.profile = true;
    out.push(face);
  }
  return out;
}

/** Marge autour du visage pour le recadrage retourné : le détecteur a besoin d'un peu de tête et de cou autour. */
const TURN_MARGIN = 0.45;

/** Visage le plus grand d'un recadrage, droit ou retourné d'un demi-tour, avec ses repères (null si aucun). */
async function bestFaceIn(src: HTMLCanvasElement, r: { x: number; y: number; w: number; h: number }, turned: boolean): Promise<{ c: HTMLCanvasElement; f: Located } | null> {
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
  const f = (await faceapi.detectAllFaces(c, detector()).withFaceLandmarks())
    .filter((x) => plausibleFace(x.landmarks.positions, x.detection.box))
    .sort((p, q) => q.detection.box.area - p.detection.box.area)[0];
  return f ? { c, f } : null;
}

/**
 * Tête à l'envers (personnage suspendu, allongé tête en bas) : le détecteur la trouve, mais les 68 repères sont posés comme
 * sur un visage droit et l'empreinte ne ressemble à personne (distance 0,5 à 0,8 au même visage droit, banc face-api). Le
 * visage est recadré et cherché droit puis retourné d'un demi-tour : s'il est plus net retourné, c'est une tête à l'envers
 * et l'empreinte du visage retourné est ajoutée (distance 0,04 à 0,16 au visage droit). Sur un visage droit, la version
 * retournée est toujours moins nette (banc : 35 visages, aucune exception) : rien n'est ajouté, donc pas de faux
 * rapprochement. Coût : deux détections sur un petit recadrage par visage.
 */
async function upsideDownPrint(src: HTMLCanvasElement, face: Located): Promise<Float32Array | null> {
  const b = face.detection.box;
  const mx = b.width * TURN_MARGIN, my = b.height * TURN_MARGIN;
  const x = Math.max(0, Math.floor(b.x - mx)), y = Math.max(0, Math.floor(b.y - my));
  const r = { x, y, w: Math.min(src.width, Math.ceil(b.x + b.width + mx)) - x, h: Math.min(src.height, Math.ceil(b.y + b.height + my)) - y };
  if (r.w < MIN_FACE_PX || r.h < MIN_FACE_PX) return null;
  const turned = await bestFaceIn(src, r, true);
  if (!turned) return null;
  const straight = await bestFaceIn(src, r, false);
  if (straight && straight.f.detection.score >= turned.f.detection.score) return null;
  await breathe();
  return printAt(turned.c, turned.f);
}

/** Morceau d'une image, en pleine résolution. */
function cropOf(src: HTMLCanvasElement, t: { x: number; y: number; width: number; height: number }): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = t.width;
  c.height = t.height;
  c.getContext('2d')?.drawImage(src, t.x, t.y, t.width, t.height, 0, 0, t.width, t.height);
  return c;
}

/**
 * Visage confirmé dans ce titre (nom sûr, ou acteur choisi par la personne) : ses empreintes servent de référence en plus
 * des photos pour les pauses suivantes. Mémoire seulement, oubliée à la fermeture du lecteur (forget).
 */
export function learn(personId: string | number, prints: Float32Array[]): void {
  const key = String(personId);
  const list = learned.get(key) || [];
  list.push(...prints);
  learned.set(key, list.slice(-MAX_LEARNED));
}

/** Image RGBA reçue d'ailleurs (coque mpv) mise dans un canevas, comme une image prise dans la page. */
export function frameFromRgba(width: number, height: number, rgba: Uint8ClampedArray<ArrayBuffer>): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('no-canvas');
  ctx.putImageData(new ImageData(rgba, width, height), 0, 0);
  return c;
}

/** Image JPEG (base64) envoyée par le lecteur natif Android, décodée dans un canevas. */
export async function frameFromJpeg(base64: string): Promise<HTMLCanvasElement> {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('no-canvas');
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return c;
}

/** Fermeture du lecteur : on oublie toutes les empreintes calculées. */
export function forget(): void {
  epoch++;
  readyRefs.clear();
  images.clear();
  photoPrints.clear();
  stillFaces.clear();
  learned.clear();
}
