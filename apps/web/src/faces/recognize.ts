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
import { upsideDownPrint } from './turned';
import { distance, isProfile, largerPhoto, overlapRatio, plausibleFace, tiles, UNNAMED_MIN_SCORE, type CastPerson, type CastRef, type FaceFound, type FaceSpot } from './match';
import { netFetch } from './net';

const MIN_FACE_PX = 36;
const MAX_FRAME_WIDTH = 1920;
const TILE_UNTIL = 4;

const detector = () => new faceapi.SsdMobilenetv1Options({ minConfidence: 0.35, maxResults: 12 });
const tileDetector = () => new faceapi.SsdMobilenetv1Options({ minConfidence: 0.6, maxResults: 12 });
const fallbackDetector = () => new faceapi.TinyFaceDetectorOptions({ inputSize: 608, scoreThreshold: 0.5 });
const MAX_PHOTOS = 6;
const MAX_STILLS = 3;
const STILL_DISTANCE = 0.68;
const STILL_MARGIN = 0.06;
const MAX_LEARNED = 6;
const PREFETCH = 4;
const WARM_GAP_MS = 250;

let lane: Promise<unknown> = Promise.resolve();

export function breathe(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function inLane<T>(job: () => Promise<T>): Promise<T> {
  const run = lane.then(breathe).then(job);
  lane = run.catch(() => undefined);
  return run;
}

export class WhoAborted extends Error {
  constructor() { super('who-aborted'); }
}

function check(signal?: AbortSignal): void {
  if (signal && signal.aborted) throw new WhoAborted();
}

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

export function prepare(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await (faceapi.tf as unknown as { ready(): Promise<void> }).ready();
      await Promise.all([
        loadNet(faceapi.nets.ssdMobilenetv1, ssdBin, ssdManifest),
        loadNet(faceapi.nets.faceLandmark68Net, landmarksBin, landmarksManifest),
        loadNet(faceapi.nets.faceRecognitionNet, recognitionBin, recognitionManifest),
        loadNet(faceapi.nets.tinyFaceDetector, tinyBin, tinyManifest),
        prepareSface().then(() => { sfaceOn = true; }, () => { sfaceOn = false; }),
      ]);
      await warmUp();
    })();
    ready.catch(() => { ready = null; });
  }
  return ready;
}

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
  }
}

const photoPrints = new Map<string, Promise<Float32Array | null>>();
const stillFaces = new Map<string, Promise<Float32Array[]>>();
const learned = new Map<string, Float32Array[]>();

type Located = faceapi.WithFaceLandmarks<{ detection: faceapi.FaceDetection }>;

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

async function printAt(input: HTMLCanvasElement | HTMLImageElement, face: Located): Promise<Float32Array> {
  const [crop] = await faceapi.extractFaces(input, [face.alignedRect]);
  const a = (await faceapi.computeFaceDescriptor(crop)) as Float32Array;
  await breathe();
  const b = (await faceapi.computeFaceDescriptor(mirrored(crop))) as Float32Array;
  const dlib = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) dlib[i] = (a[i] + b[i]) / 2;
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
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('photo'));
    img.src = url;
  });
}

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
    void p.then(() => { if (epoch !== at) photoPrints.delete(url); });
  }
  return p;
}

function photosOf(person: CastPerson): string[] {
  const all = [person.photo, ...(person.photos || [])].filter((u): u is string => !!u).map(largerPhoto);
  return [...new Set(all)].slice(0, MAX_PHOTOS);
}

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

export async function castPrints(cast: CastPerson[], progress?: (done: number, total: number, person: CastPerson) => void, signal?: AbortSignal): Promise<CastRef[]> {
  await prepare();
  const out: CastRef[] = [];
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

export async function warm(cast: CastPerson[], alive: () => boolean): Promise<void> {
  const id = ++warming;
  const at = epoch;
  await prepare();
  for (const person of cast) {
    if (id !== warming || at !== epoch || !alive()) return;
    if (isReady(person)) continue;
    await refOf(person);
    await new Promise((r) => setTimeout(r, WARM_GAP_MS));
  }
}

export class FrameProtectedError extends Error {
  constructor() { super('frame-protected'); }
}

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

export async function facesIn(frame: HTMLCanvasElement, signal?: AbortSignal, spotted?: (faces: FaceSpot[]) => void): Promise<FaceFound[]> {
  await prepare();
  check(signal);
  const input = leveled(frame);
  type Spot = { f: Located; src: HTMLCanvasElement; orig: HTMLCanvasElement; dx: number; dy: number };
  const spots: Spot[] = [];
  const real = (f: Located) => plausibleFace(f.landmarks.positions, f.detection.box);
  const whole = (await inLane(async () => faceapi.detectAllFaces(input, detector()).withFaceLandmarks())).filter(real);
  for (const f of whole) spots.push({ f, src: input, orig: frame, dx: 0, dy: 0 });
  if (spotted) {
    const sure = whole.filter((f) => f.detection.score >= UNNAMED_MIN_SCORE).map((f) => {
      const b = f.detection.box;
      return { box: { x: b.x, y: b.y, width: b.width, height: b.height }, points: f.landmarks.positions.map((q) => [q.x, q.y] as [number, number]) };
    });
    if (sure.length) spotted(sure);
  }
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
    const turned = await inLane(() => upsideDownPrint(s.src, s.f, { detect: async (c) => (await faceapi.detectAllFaces(c, detector()).withFaceLandmarks()).filter(real), print: printAt, breathe }));
    if (turned) alt.push(turned);
    const face: FaceFound = { box, descriptor, alt, score: s.f.detection.score };
    if (isProfile(s.f.landmarks.positions)) face.profile = true;
    out.push(face);
  }
  return out;
}

function cropOf(src: HTMLCanvasElement, t: { x: number; y: number; width: number; height: number }): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = t.width;
  c.height = t.height;
  c.getContext('2d')?.drawImage(src, t.x, t.y, t.width, t.height, 0, 0, t.width, t.height);
  return c;
}

export function learn(personId: string | number, prints: Float32Array[]): void {
  const key = String(personId);
  const list = learned.get(key) || [];
  list.push(...prints);
  learned.set(key, list.slice(-MAX_LEARNED));
}

export function frameFromRgba(width: number, height: number, rgba: Uint8ClampedArray<ArrayBuffer>): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('no-canvas');
  ctx.putImageData(new ImageData(rgba, width, height), 0, 0);
  return c;
}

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

export function forget(): void {
  epoch++;
  readyRefs.clear();
  images.clear();
  photoPrints.clear();
  stillFaces.clear();
  learned.clear();
}
