/*
 * Moteur de « Qui est à l'écran ? » (LAST-1692), chargé seulement au premier usage : face-api (licence MIT) et les poids
 * de ses modèles (détection SSD MobileNet et Tiny, 68 repères, empreintes dlib ResNet), environ 13 Mo mis en cache par le
 * navigateur. Rien n'est à la charge du démarrage de l'app.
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
import { largerPhoto, type CastPerson, type CastRef, type FaceFound } from './match';

/** Visage trop petit dans l'image (pixels) : empreinte peu fiable, on l'ignore. */
const MIN_FACE_PX = 36;
/** Image analysée ramenée à cette largeur au plus : assez pour les visages, sans payer une image 4K. */
const MAX_FRAME_WIDTH = 1280;

/**
 * Seuil du détecteur : 0,35 plutôt que 0,5 (visages de trois-quarts, maquillés ou dans l'ombre). Les faux visages qu'il
 * laisse passer ne ressemblent à aucun acteur : ils restent « non identifiés », sans nom inventé.
 */
const detector = () => new faceapi.SsdMobilenetv1Options({ minConfidence: 0.35, maxResults: 12 });
/** Second détecteur, plus léger, quand le premier ne trouve rien (il voit mieux certains visages maquillés). */
const fallbackDetector = () => new faceapi.TinyFaceDetectorOptions({ inputSize: 608, scoreThreshold: 0.5 });
/** Photos par acteur au plus (profil TMDB + autres profils) : plus d'angles, au prix d'un calcul plus long. */
const MAX_PHOTOS = 6;
/** Visages confirmés retenus par acteur pendant la lecture (voir learn). */
const MAX_LEARNED = 6;

interface ManifestGroup { weights: Parameters<typeof faceapi.tf.io.decodeWeights>[1] }

async function loadNet(net: { loadFromWeightMap(m: faceapi.tf.NamedTensorMap): void }, binUrl: string, manifestUrl: string): Promise<void> {
  const [bin, manifest] = await Promise.all([
    fetch(binUrl).then((r) => { if (!r.ok) throw new Error('model-http-' + r.status); return r.arrayBuffer(); }),
    fetch(manifestUrl).then((r) => r.json() as Promise<ManifestGroup[]>),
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
      ]);
    })();
    ready.catch(() => { ready = null; });
  }
  return ready;
}

/** Empreintes des photos du casting, par adresse de photo : mémoire seulement, vidée par forget(). */
const photoPrints = new Map<string, Promise<Float32Array | null>>();
/** Empreintes de visages vus dans ce titre et confirmés (sûrs, ou choisis par la personne), par acteur : mémoire seulement. */
const learned = new Map<string, Float32Array[]>();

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
async function printAt(input: faceapi.TNetInput, rect: faceapi.FaceDetection): Promise<Float32Array> {
  const [crop] = await faceapi.extractFaces(input, [rect]);
  const a = (await faceapi.computeFaceDescriptor(crop)) as Float32Array;
  const b = (await faceapi.computeFaceDescriptor(mirrored(crop))) as Float32Array;
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = (a[i] + b[i]) / 2;
  return out;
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

async function printOfPhoto(url: string): Promise<Float32Array | null> {
  try {
    const img = await loadImage(url);
    // Plusieurs visages sur la photo (rare) : on garde le plus grand, celui de l'acteur.
    const all = await faceapi.detectAllFaces(img, detector()).withFaceLandmarks();
    const main = all.sort((a, b) => b.detection.box.area - a.detection.box.area)[0];
    return main ? await printAt(img, main.alignedRect) : null;
  } catch (_) {
    return null;
  }
}

function printOf(url: string): Promise<Float32Array | null> {
  let p = photoPrints.get(url);
  if (!p) { p = printOfPhoto(url); photoPrints.set(url, p); }
  return p;
}

/** Photos d'un acteur à comparer : son profil, puis ses autres photos, sans doublon. */
function photosOf(person: CastPerson): string[] {
  const all = [person.photo, ...(person.photos || [])].filter((u): u is string => !!u).map(largerPhoto);
  return [...new Set(all)].slice(0, MAX_PHOTOS);
}

/**
 * Empreintes du casting (photos TMDB), calculées une fois par lecture. Un acteur sans photo exploitable n'en a aucune.
 * `progress(fait, total)` suit le calcul, qui prend quelques secondes la première fois pour un casting de 30 personnes.
 */
export async function castPrints(cast: CastPerson[], progress?: (done: number, total: number) => void): Promise<CastRef[]> {
  await prepare();
  let done = 0;
  // Photos téléchargées en parallèle ; le calcul des empreintes passe de toute façon une par une par le GPU.
  return Promise.all(cast.map(async (person) => {
    const prints = await Promise.all(photosOf(person).map(printOf));
    if (progress) progress(++done, cast.length);
    return { person, descriptors: [...prints.filter((d): d is Float32Array => !!d), ...(learned.get(String(person.id)) || [])] };
  }));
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
export async function facesIn(frame: HTMLCanvasElement): Promise<FaceFound[]> {
  await prepare();
  const input = leveled(frame);
  let found = await faceapi.detectAllFaces(input, detector()).withFaceLandmarks();
  if (!found.length) found = await faceapi.detectAllFaces(input, fallbackDetector()).withFaceLandmarks();
  const out: FaceFound[] = [];
  for (const f of found) {
    const b = f.detection.box;
    if (b.width < MIN_FACE_PX || b.height < MIN_FACE_PX) continue;
    const descriptor = await printAt(input, f.alignedRect);
    const alt = input === frame ? [] : [await printAt(frame, f.alignedRect)];
    out.push({ box: { x: b.x, y: b.y, width: b.width, height: b.height }, descriptor, alt });
  }
  return out;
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
  photoPrints.clear();
  learned.clear();
}
