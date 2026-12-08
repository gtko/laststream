/*
 * Second avis pour « Qui est à l'écran ? » : SFace (OpenCV Zoo, licence Apache-2.0, ~10 Mo en int8), exécuté sur l'appareil
 * par ONNX Runtime (WebAssembly). Chargé avec le moteur de visages, seulement au premier usage.
 *
 * Mesuré sur un jeu de 7 personnes (portrait de référence, deux autres photos en requête, telles quelles, réduites, floues,
 * assombries) : il sépare la bonne personne des autres 20 à 40 % mieux que l'empreinte dlib seule, et l'aide encore quand
 * ils sont combinés (voir match.ts, distance). Mêmes règles RGPD que recognize.ts : rien n'est gardé ni envoyé.
 */
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import glueUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url';
import modelUrl from './models/sface_2021dec_int8.onnx?url';
import { pointAt, val as v } from './num';

interface Point { x: number; y: number }

/** Taille d'entrée du modèle et repères du visage aligné (yeux, nez, coins de la bouche), ceux d'ArcFace / SFace. */
const SIZE = 112;
const TEMPLATE: Point[] = [
  { x: 38.2946, y: 51.6963 }, { x: 73.5318, y: 51.5014 }, { x: 56.0252, y: 71.7366 }, { x: 41.5493, y: 92.3655 }, { x: 70.7299, y: 92.2041 },
];

let session: Promise<ort.InferenceSession> | null = null;

/** Charge le modèle une fois ; rejet si WebAssembly ou le modèle manquent (l'empreinte dlib reste seule). */
export function prepareSface(): Promise<ort.InferenceSession> {
  if (!session) {
    ort.env.wasm.numThreads = 1; // sans isolation cross-origin, pas de threads
    ort.env.wasm.wasmPaths = { wasm: wasmUrl, mjs: glueUrl };
    session = ort.InferenceSession.create(modelUrl, { executionProviders: ['wasm'] });
    session.catch(() => { session = null; });
  }
  return session;
}

const mean = (pts: Point[]): Point => ({ x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length });

/** Cinq repères tirés des 68 de face-api : centres des yeux, bout du nez, coins de la bouche. */
export function fivePoints(p: Point[]): Point[] {
  return [mean(p.slice(36, 42)), mean(p.slice(42, 48)), pointAt(p, 30), pointAt(p, 48), pointAt(p, 54)];
}

/**
 * Similitude (rotation, échelle, translation) qui envoie au mieux `src` sur `dst`, au sens des moindres carrés :
 * x' = a·x − b·y + tx, y' = b·x + a·y + ty.
 */
export function similarity(src: Point[], dst: Point[]): { a: number; b: number; tx: number; ty: number } {
  const ms = mean(src);
  const md = mean(dst);
  let re = 0;
  let im = 0;
  let den = 0;
  src.forEach((s, i) => {
    const d = pointAt(dst, i);
    const sx = s.x - ms.x;
    const sy = s.y - ms.y;
    const dx = d.x - md.x;
    const dy = d.y - md.y;
    re += sx * dx + sy * dy;
    im += sx * dy - sy * dx;
    den += sx * sx + sy * sy;
  });
  const a = den ? re / den : 1;
  const b = den ? im / den : 0;
  return { a, b, tx: md.x - (a * ms.x - b * ms.y), ty: md.y - (b * ms.x + a * ms.y) };
}

function aligned(input: CanvasImageSource, landmarks: Point[], mirror: boolean): Float32Array {
  const c = document.createElement('canvas');
  c.width = SIZE;
  c.height = SIZE;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('no-canvas');
  const t = similarity(fivePoints(landmarks), TEMPLATE);
  if (mirror) ctx.setTransform(-1, 0, 0, 1, SIZE, 0);
  ctx.transform(t.a, t.b, -t.b, t.a, t.tx, t.ty);
  ctx.drawImage(input, 0, 0);
  const px = ctx.getImageData(0, 0, SIZE, SIZE).data;
  // Entrée du modèle : BGR, 0 à 255, plans séparés (comme cv.dnn.blobFromImage d'OpenCV).
  const n = SIZE * SIZE;
  const out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    out[i] = v(px, i * 4 + 2);
    out[n + i] = v(px, i * 4 + 1);
    out[2 * n + i] = v(px, i * 4);
  }
  return out;
}

function unit(v: Float32Array): Float32Array {
  let s = 0;
  for (const x of v) s += x * x;
  const k = s ? 1 / Math.sqrt(s) : 0;
  return v.map((x) => x * k);
}

/** Empreinte SFace (128 valeurs, norme 1) du visage repéré, moyenne avec celle de son reflet. */
export async function sfacePrint(input: CanvasImageSource, landmarks: Point[]): Promise<Float32Array> {
  const s = await prepareSface();
  const run = async (mirror: boolean) => {
    const [inName] = s.inputNames;
    const [outName] = s.outputNames;
    if (!inName || !outName) throw new Error('model_io');
    const out = await s.run({ [inName]: new ort.Tensor('float32', aligned(input, landmarks, mirror), [1, 3, SIZE, SIZE]) });
    const t = out[outName];
    if (!t) throw new Error('model_io');
    return unit(t.data as Float32Array);
  };
  const a = await run(false);
  const b = await run(true);
  return unit(a.map((x, i) => x + v(b, i)));
}
