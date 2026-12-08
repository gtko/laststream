/*
 * Travailleur du karaoké : rééchantillonnage, banc de filtres, modèle CTC (ONNX Runtime, WebAssembly, un seul fil) et
 * alignement des mots, hors du fil de l'interface. Le modèle est téléchargé une fois puis gardé dans le cache du navigateur.
 */
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import glueUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url';
import { alignWords, parseTokens } from './ctc';
import { fbank, FBANK_BINS } from './fbank';
import { resample } from './audio';
import { loadModelFiles, type ModelSource } from './model';
import { val as v } from './num';

/** Portée du travailleur, typée au minimum (le projet est compilé avec les types du DOM). */
const scope = self as unknown as {
  postMessage(message: WorkerReply, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
};

export type WorkerRequest =
  | { type: 'prepare'; source: ModelSource }
  | { type: 'align'; id: number; source: ModelSource; pcm: Float32Array; rate: number; words: string[] }
  /** Probabilité de parole par trame (1 − p(blanc)) : détection de voix du modèle, pour caler les sous-titres. */
  | { type: 'speech'; id: number; source: ModelSource; pcm: Float32Array; rate: number };

export type WorkerReply =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready' }
  | { type: 'done'; id: number; times: Float32Array; ms: number }
  | { type: 'error'; id: number; error: string };

let model: Promise<{ session: ort.InferenceSession; tokens: Map<string, number> }> | null = null;

function prepare(source: ModelSource): Promise<{ session: ort.InferenceSession; tokens: Map<string, number> }> {
  if (!model) {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = { wasm: wasmUrl, mjs: glueUrl };
    model = loadModelFiles(source, (loaded, total) => scope.postMessage({ type: 'progress', loaded, total }))
      .then(async ({ model: bytes, tokens }) => ({
        session: await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }),
        tokens: parseTokens(tokens),
      }));
    model.catch(() => { model = null; });
  }
  return model;
}

/** Sortie du modèle (log-probabilités [trames, classes]) pour un extrait à 16 kHz ; null si trop court. */
async function logits(source: ModelSource, pcm: Float32Array): Promise<{ data: Float32Array; T: number; C: number; dispose(): void } | null> {
  const { session } = await prepare(source);
  const { data, frames } = fbank(pcm);
  if (frames < 4) return null;
  // Le modèle attend [1, 80, trames].
  const x = new Float32Array(FBANK_BINS * frames);
  for (let f = 0; f < frames; f++) for (let b = 0; b < FBANK_BINS; b++) x[b * frames + f] = v(data, f * FBANK_BINS + b);
  const [inName, lenName] = session.inputNames;
  const [outName] = session.outputNames;
  if (!inName || !lenName || !outName) throw new Error('model_io');
  const out = await session.run({
    [inName]: new ort.Tensor('float32', x, [1, FBANK_BINS, frames]),
    [lenName]: new ort.Tensor('int64', BigInt64Array.from([BigInt(frames)]), [1]),
  });
  const dispose = (): void => { for (const t of Object.values(out)) t.dispose(); };
  const lp = out[outName];
  if (!lp) { dispose(); return null; }
  const [, T = 0, C = 0] = lp.dims;
  return { data: lp.data as Float32Array, T, C, dispose };
}

async function align(req: Extract<WorkerRequest, { type: 'align' }>): Promise<Float32Array> {
  const { tokens } = await prepare(req.source);
  const pcm = resample(req.pcm, req.rate);
  const lp = await logits(req.source, pcm);
  if (!lp) return new Float32Array(req.words.length * 2).fill(NaN);
  const words = alignWords(lp.data, lp.T, lp.C, req.words, tokens, pcm.length / 16000 / lp.T);
  lp.dispose();
  const times = new Float32Array(words.length * 2);
  words.forEach((w, i) => { times[2 * i] = w.start; times[2 * i + 1] = w.end; });
  return times;
}

async function speech(req: Extract<WorkerRequest, { type: 'speech' }>): Promise<Float32Array> {
  const lp = await logits(req.source, resample(req.pcm, req.rate));
  if (!lp) return new Float32Array(0);
  const out = new Float32Array(lp.T);
  const blank = lp.C - 1;
  // Softmax recalculé sur la ligne : juste que la sortie soit des log-probabilités ou des scores bruts.
  for (let t = 0; t < lp.T; t++) {
    const row = t * lp.C;
    let m = -Infinity;
    for (let c = 0; c < lp.C; c++) m = Math.max(m, v(lp.data, row + c, -Infinity));
    let sum = 0;
    for (let c = 0; c < lp.C; c++) sum += Math.exp(v(lp.data, row + c, -Infinity) - m);
    out[t] = 1 - Math.exp(v(lp.data, row + blank, -Infinity) - m) / sum;
  }
  lp.dispose();
  return out;
}

/** Une inférence à la fois (karaoké et synchro partagent la session). */
let chain: Promise<unknown> = Promise.resolve();

scope.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  if (req.type === 'prepare') {
    prepare(req.source).then(() => scope.postMessage({ type: 'ready' }), () => undefined);
    return;
  }
  const run = (): Promise<Float32Array> => (req.type === 'speech' ? speech(req) : align(req));
  const job = chain.then(() => { const t0 = performance.now(); return run().then((times) => ({ times, ms: performance.now() - t0 })); });
  chain = job.catch(() => undefined);
  job.then(
    ({ times, ms }) => scope.postMessage({ type: 'done', id: req.id, times, ms }, [times.buffer]),
    (err: unknown) => scope.postMessage({ type: 'error', id: req.id, error: err instanceof Error ? err.message : String(err) }),
  );
};
