import { charLikeness, DINO_URL, EMB_SIZE, HEAD_SIZE, HEADS_URL, headSquare, parseHeads, pooled, rankChars, rgbaToChw, verdict, type CharPrints, type HeadBox } from './charModel';
import { overlapRatio, type CastPerson, type FaceBox, type FaceMatch } from './match';
import { netFetch } from './net';

export interface CharImage { url: string; named: boolean }
export interface CharRef { key: string; person: CastPerson; images: CharImage[] }

const MAX_PAUSE_HEADS = 4;
const MAX_IMAGES = 8;
const WARM_GAP_MS = 200;
const COLD_BUDGET_MS = 6000;
const FACE_OVERLAP = 0.3;

export class CharAborted extends Error {
  constructor() { super('char-aborted'); }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Reply { id: number; ok: boolean; out?: Float32Array; dims?: number[]; error?: string }

let worker: Worker | null = null;
let ready: Promise<void> | null = null;
let seq = 0;
const waiting = new Map<number, { resolve(r: Reply): void; reject(e: Error): void }>();
let chain: Promise<unknown> = Promise.resolve();

function startWorker(): Worker {
  const w = new Worker(new URL('./charWorker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<Reply>) => {
    const job = waiting.get(e.data.id);
    if (!job) return;
    waiting.delete(e.data.id);
    if (e.data.ok) job.resolve(e.data);
    else job.reject(new Error(e.data.error || 'char-worker'));
  };
  w.onerror = () => {
    for (const job of waiting.values()) job.reject(new Error('char-worker'));
    waiting.clear();
  };
  return w;
}

interface Models { dino: ArrayBuffer; heads: ArrayBuffer }

function call(op: 'load' | 'embed' | 'heads', data?: Float32Array, models?: Models): Promise<Reply> {
  const run = chain.then(() => new Promise<Reply>((resolve, reject) => {
    if (!worker) worker = startWorker();
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, op, data, models }, data ? [data.buffer] : models ? [models.dino, models.heads] : []);
  }));
  chain = run.catch(() => undefined);
  return run;
}

const MODEL_CACHE = 'laststream-char-models-v1';

export async function charModel(url: string): Promise<ArrayBuffer> {
  const cache = await openModelCache();
  const hit = cache ? await cache.match(url).catch(() => undefined) : undefined;
  if (hit) return hit.arrayBuffer();
  const res = await netFetch(url, { mode: 'cors', credentials: 'omit' });
  if (!res.ok) throw new Error('model-http-' + res.status);
  const buf = await res.arrayBuffer();
  if (cache) await cache.put(url, new Response(buf.slice(0), { headers: { 'Content-Type': 'application/octet-stream' } })).catch(() => {});
  return buf;
}

async function openModelCache(): Promise<Cache | null> {
  try { return typeof caches === 'undefined' ? null : await caches.open(MODEL_CACHE); } catch { return null; }
}

export function prepareChars(): Promise<void> {
  if (!ready) {
    ready = Promise.all([charModel(DINO_URL), charModel(HEADS_URL)])
      .then(([dino, heads]) => call('load', undefined, { dino, heads }))
      .then(() => undefined);
    ready.catch(() => { ready = null; });
  }
  return ready;
}

function canvas(w: number, h: number): CanvasRenderingContext2D {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('no-canvas');
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

type Src = HTMLCanvasElement | HTMLImageElement;
const sizeOf = (s: Src) => ({ width: s instanceof HTMLImageElement ? s.naturalWidth : s.width, height: s instanceof HTMLImageElement ? s.naturalHeight : s.height });

async function embed(src: Src, zone?: { x: number; y: number; width: number; height: number }): Promise<Float32Array> {
  const { width, height } = sizeOf(src);
  const z = zone || { x: 0, y: 0, width, height };
  const ctx = canvas(EMB_SIZE, EMB_SIZE);
  ctx.drawImage(src, z.x, z.y, z.width, z.height, 0, 0, EMB_SIZE, EMB_SIZE);
  const px = ctx.getImageData(0, 0, EMB_SIZE, EMB_SIZE).data;
  const r = await call('embed', rgbaToChw(px, EMB_SIZE, EMB_SIZE, true));
  const tokens = r.dims ? r.dims[1] : (r.out as Float32Array).length / 384;
  return pooled(r.out as Float32Array, tokens);
}

async function headsIn(src: Src): Promise<HeadBox[]> {
  const { width, height } = sizeOf(src);
  const scale = HEAD_SIZE / Math.max(width, height);
  const ctx = canvas(HEAD_SIZE, HEAD_SIZE);
  ctx.fillStyle = 'rgb(114,114,114)';
  ctx.fillRect(0, 0, HEAD_SIZE, HEAD_SIZE);
  ctx.drawImage(src, 0, 0, Math.round(width * scale), Math.round(height * scale));
  const px = ctx.getImageData(0, 0, HEAD_SIZE, HEAD_SIZE).data;
  const r = await call('heads', rgbaToChw(px, HEAD_SIZE, HEAD_SIZE, false));
  const n = r.dims ? r.dims[2] : (r.out as Float32Array).length / 5;
  return parseHeads(r.out as Float32Array, n, scale);
}

function loadOnce(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('char-image'));
    img.src = url;
  });
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return loadOnce(url).catch(() => sleep(1000).then(() => loadOnce(url)));
}

const prints = new Map<string, Float32Array[]>();
const done = new Set<string>();
let epoch = 0;
let urgent = 0;

async function imagePrints(image: CharImage): Promise<Float32Array[]> {
  const img = await loadImage(image.url);
  const heads = await headsIn(img);
  const { width, height } = sizeOf(img);
  if (!image.named) return heads.length === 1 ? [await embed(img, headSquare(heads[0], width, height))] : [];
  const out = [await embed(img)];
  if (heads[0]) out.push(await embed(img, headSquare(heads[0], width, height)));
  return out;
}

async function warmOne(ref: CharRef, at: number, alive: () => boolean, background: boolean): Promise<void> {
  for (const image of ref.images.slice(0, MAX_IMAGES)) {
    const id = ref.key + ' ' + image.url;
    if (done.has(id)) continue;
    while (background && urgent && alive()) await sleep(100);
    if (!alive() || at !== epoch) return;
    const got = await imagePrints(image).catch(() => [] as Float32Array[]);
    if (at !== epoch) return;
    done.add(id);
    if (got.length) prints.set(ref.key, [...(prints.get(ref.key) || []), ...got]);
    if (background) await sleep(WARM_GAP_MS);
  }
}

export async function warmChars(refs: CharRef[], alive: () => boolean): Promise<void> {
  const at = epoch;
  await prepareChars();
  for (const ref of refs) {
    if (!alive() || at !== epoch) return;
    await warmOne(ref, at, alive, true);
  }
}

const isWarm = (ref: CharRef) => ref.images.slice(0, MAX_IMAGES).every((i) => done.has(ref.key + ' ' + i.url));

export function learnChar(key: string, print: Float32Array[]): void {
  if (!print.length) return;
  prints.set(key, [...(prints.get(key) || []), ...print]);
}

export function forgetChars(): void {
  epoch++;
  prints.clear();
  done.clear();
  if (worker) worker.terminate();
  worker = null;
  ready = null;
  for (const job of waiting.values()) job.reject(new CharAborted());
  waiting.clear();
  chain = Promise.resolve();
}

export interface CharResult {
  matches: FaceMatch[];
  ranking: CastPerson[];
}

export interface CharOptions {
  signal?: AbortSignal;
  skip?: FaceBox[];
  warmCold?: boolean;
  progress?(done: number, total: number): void;
}

export async function identifyChars(frame: HTMLCanvasElement, refs: CharRef[], opts: CharOptions = {}): Promise<CharResult> {
  const { signal } = opts;
  const alive = () => !(signal && signal.aborted);
  const check = () => { if (!alive()) throw new CharAborted(); };
  urgent++;
  try {
    await prepareChars();
    check();
    const at = epoch;
    const cold = opts.warmCold === false ? [] : refs.filter((r) => !isWarm(r));
    const until = Date.now() + COLD_BUDGET_MS;
    const inTime = () => alive() && Date.now() < until;
    for (const pass of [1, MAX_IMAGES]) {
      for (let i = 0; i < cold.length && inTime(); i++) {
        opts.progress?.(i, cold.length);
        await warmOne({ ...cold[i], images: cold[i].images.slice(0, pass) }, at, inTime, false);
      }
    }
    check();
    const known: CharPrints[] = refs.map((r) => ({ key: r.key, prints: prints.get(r.key) || [] })).filter((r) => r.prints.length);
    const byKey = new Map(refs.map((r) => [r.key, r.person]));
    if (!known.length) return { matches: [], ranking: [] };
    const skip = opts.skip || [];
    const heads = (await headsIn(frame))
      .filter((h) => !skip.some((f) => overlapRatio(h, f) > FACE_OVERLAP))
      .slice(0, MAX_PAUSE_HEADS);
    check();
    const matches: FaceMatch[] = [];
    for (const h of heads) {
      const v = await embed(frame, headSquare(h, frame.width, frame.height));
      check();
      const ranked = rankChars(v, known);
      const pick = verdict(ranked);
      const candidates = ranked.slice(0, 4).map((c) => ({ person: byKey.get(c.key) as CastPerson, distance: 1 - c.score, likeness: charLikeness(c.score) }));
      matches.push({
        box: { x: h.x, y: h.y, width: h.width, height: h.height },
        person: pick.key ? byKey.get(pick.key) || null : null,
        likely: pick.likely,
        distance: ranked[0] ? 1 - ranked[0].score : 1,
        candidates,
        prints: [v],
        char: true,
      });
    }
    const ranking = heads.length ? [] : rankChars(await embed(frame), known).map((c) => byKey.get(c.key) as CastPerson);
    check();
    return { matches: matches.sort((a, b) => a.box.x - b.box.x), ranking };
  } finally {
    urgent--;
  }
}
