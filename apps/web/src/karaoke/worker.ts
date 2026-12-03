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

/** Portée du travailleur, typée au minimum (le projet est compilé avec les types du DOM). */
const scope = self as unknown as {
  postMessage(message: WorkerReply, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
};

export type WorkerRequest =
  | { type: 'prepare'; source: ModelSource }
  | { type: 'align'; id: number; source: ModelSource; pcm: Float32Array; rate: number; words: string[] };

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

async function align(req: Extract<WorkerRequest, { type: 'align' }>): Promise<Float32Array> {
  const { session, tokens } = await prepare(req.source);
  const pcm = resample(req.pcm, req.rate);
  const { data, frames } = fbank(pcm);
  if (frames < 4) return new Float32Array(req.words.length * 2).fill(NaN);
  // Le modèle attend [1, 80, trames].
  const x = new Float32Array(FBANK_BINS * frames);
  for (let f = 0; f < frames; f++) for (let b = 0; b < FBANK_BINS; b++) x[b * frames + f] = data[f * FBANK_BINS + b];
  const out = await session.run({
    [session.inputNames[0]]: new ort.Tensor('float32', x, [1, FBANK_BINS, frames]),
    [session.inputNames[1]]: new ort.Tensor('int64', BigInt64Array.from([BigInt(frames)]), [1]),
  });
  const lp = out[session.outputNames[0]];
  const [, T, C] = lp.dims as number[];
  const words = alignWords(lp.data as Float32Array, T, C, req.words, tokens, pcm.length / 16000 / T);
  for (const k of Object.keys(out)) out[k].dispose();
  const times = new Float32Array(words.length * 2);
  words.forEach((w, i) => { times[2 * i] = w.start; times[2 * i + 1] = w.end; });
  return times;
}

scope.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  if (req.type === 'prepare') {
    prepare(req.source).then(() => scope.postMessage({ type: 'ready' }), () => undefined);
    return;
  }
  const t0 = performance.now();
  align(req).then(
    (times) => scope.postMessage({ type: 'done', id: req.id, times, ms: performance.now() - t0 }, [times.buffer]),
    (err: unknown) => scope.postMessage({ type: 'error', id: req.id, error: err instanceof Error ? err.message : String(err) }),
  );
};
