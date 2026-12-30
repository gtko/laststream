import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import glueUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url';
import modelUrl from './models/sface_2021dec_int8.onnx?url';

interface Point { x: number; y: number }

const SIZE = 112;
const TEMPLATE: Point[] = [
  { x: 38.2946, y: 51.6963 }, { x: 73.5318, y: 51.5014 }, { x: 56.0252, y: 71.7366 }, { x: 41.5493, y: 92.3655 }, { x: 70.7299, y: 92.2041 },
];

let session: Promise<ort.InferenceSession> | null = null;

export function prepareSface(): Promise<ort.InferenceSession> {
  if (!session) {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = { wasm: wasmUrl, mjs: glueUrl };
    session = ort.InferenceSession.create(modelUrl, { executionProviders: ['wasm'] });
    session.catch(() => { session = null; });
  }
  return session;
}

const mean = (pts: Point[]): Point => ({ x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length });

export function fivePoints(p: Point[]): Point[] {
  return [mean(p.slice(36, 42)), mean(p.slice(42, 48)), p[30], p[48], p[54]];
}

export function similarity(src: Point[], dst: Point[]): { a: number; b: number; tx: number; ty: number } {
  const ms = mean(src);
  const md = mean(dst);
  let re = 0;
  let im = 0;
  let den = 0;
  for (let i = 0; i < src.length; i++) {
    const sx = src[i].x - ms.x;
    const sy = src[i].y - ms.y;
    const dx = dst[i].x - md.x;
    const dy = dst[i].y - md.y;
    re += sx * dx + sy * dy;
    im += sx * dy - sy * dx;
    den += sx * sx + sy * sy;
  }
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
  const n = SIZE * SIZE;
  const out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    out[i] = px[i * 4 + 2];
    out[n + i] = px[i * 4 + 1];
    out[2 * n + i] = px[i * 4];
  }
  return out;
}

function unit(v: Float32Array): Float32Array {
  let s = 0;
  for (const x of v) s += x * x;
  const k = s ? 1 / Math.sqrt(s) : 0;
  return v.map((x) => x * k);
}

export async function sfacePrint(input: CanvasImageSource, landmarks: Point[]): Promise<Float32Array> {
  const s = await prepareSface();
  const run = async (mirror: boolean) => {
    const feeds: Record<string, ort.Tensor> = {};
    feeds[s.inputNames[0]] = new ort.Tensor('float32', aligned(input, landmarks, mirror), [1, 3, SIZE, SIZE]);
    const out = await s.run(feeds);
    return unit(out[s.outputNames[0]].data as Float32Array);
  };
  const a = await run(false);
  const b = await run(true);
  return unit(a.map((v, i) => v + b[i]));
}
