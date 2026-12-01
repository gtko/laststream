/*
 * Moteur de « Qui est à l'écran ? » (LAST-1692), chargé seulement au premier usage : face-api (licence MIT) et les poids
 * de ses modèles (détection SSD MobileNet, 68 repères, empreintes dlib ResNet), environ 13 Mo mis en cache par le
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
import { largerPhoto, type CastPerson, type CastRef, type FaceFound } from './match';

/** Visage trop petit dans l'image (pixels) : empreinte peu fiable, on l'ignore. */
const MIN_FACE_PX = 36;
/** Image analysée ramenée à cette largeur au plus : assez pour les visages, sans payer une image 4K. */
const MAX_FRAME_WIDTH = 1280;

const detector = () => new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5, maxResults: 12 });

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
      ]);
    })();
    ready.catch(() => { ready = null; });
  }
  return ready;
}

/** Empreintes des photos du casting, par adresse de photo : mémoire seulement, vidée par forget(). */
const photoPrints = new Map<string, Promise<Float32Array | null>>();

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
    const all = await faceapi.detectAllFaces(img, detector()).withFaceLandmarks().withFaceDescriptors();
    const main = all.sort((a, b) => b.detection.box.area - a.detection.box.area)[0];
    return main ? main.descriptor : null;
  } catch (_) {
    return null;
  }
}

/** Empreintes du casting (photos TMDB), calculées une fois par lecture. Un acteur sans photo exploitable n'en a aucune. */
export async function castPrints(cast: CastPerson[]): Promise<CastRef[]> {
  await prepare();
  const out: CastRef[] = [];
  for (const person of cast) {
    if (!person.photo) { out.push({ person, descriptors: [] }); continue; }
    const url = largerPhoto(person.photo);
    let p = photoPrints.get(url);
    if (!p) { p = printOfPhoto(url); photoPrints.set(url, p); }
    const d = await p;
    out.push({ person, descriptors: d ? [d] : [] });
  }
  return out;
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

/** Visages de l'image et leurs empreintes, en coordonnées de l'image analysée. */
export async function facesIn(frame: HTMLCanvasElement): Promise<FaceFound[]> {
  await prepare();
  const found = await faceapi.detectAllFaces(frame, detector()).withFaceLandmarks().withFaceDescriptors();
  return found
    .filter((f) => f.detection.box.width >= MIN_FACE_PX && f.detection.box.height >= MIN_FACE_PX)
    .map((f) => {
      const b = f.detection.box;
      return { box: { x: b.x, y: b.y, width: b.width, height: b.height }, descriptor: f.descriptor };
    });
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
}
