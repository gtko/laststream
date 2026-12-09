/*
 * Travailleur du floutage des scènes sensibles (LAST-1736) : encodeur d'image TinyCLIP (ONNX Runtime, WebAssembly, un seul
 * fil) hors du fil de l'interface. Reçoit des pixels 224 × 224, renvoie le vecteur de l'image. Rien n'est gardé.
 */
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import glueUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url';
import { INPUT_SIZE, toTensor } from './classify';
import { loadSensitiveModel } from './model';
import { httpFetch } from '../data/network';
import { provideFetch } from '../ml/net';

// Un travailleur a sa propre portée globale : le réseau branché par composition.ts n'y existe pas, on le branche ici
// (sans quoi le téléchargement du modèle échouait en « network_not_provided »).
provideFetch(httpFetch);

const scope = self as unknown as {
  postMessage(message: WorkerReply, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
};

export type WorkerRequest =
  | { type: 'prepare'; model?: ArrayBuffer }
  | { type: 'embed'; id: number; rgba: Uint8ClampedArray };

export type WorkerReply =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready' }
  | { type: 'embedding'; id: number; emb: Float32Array; ms: number }
  | { type: 'error'; id: number; error: string };

let session: Promise<ort.InferenceSession> | null = null;

/** `model` : modèle livré avec l'app (lu par le fil de l'interface) ; sinon téléchargé ou repris du cache. */
function prepare(model?: ArrayBuffer): Promise<ort.InferenceSession> {
  if (!session) {
    ort.env.wasm.numThreads = 1; // sans isolation cross-origin, pas de threads
    ort.env.wasm.wasmPaths = { wasm: wasmUrl, mjs: glueUrl };
    const bytes = model
      ? Promise.resolve(new Uint8Array(model))
      : loadSensitiveModel((loaded, total) => scope.postMessage({ type: 'progress', loaded, total }));
    session = bytes
      .then((bytes) => ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }));
    session.catch(() => { session = null; });
  }
  return session;
}

async function embed(rgba: Uint8ClampedArray): Promise<Float32Array> {
  const s = await prepare();
  const x = new ort.Tensor('float32', toTensor(rgba), [1, 3, INPUT_SIZE, INPUT_SIZE]);
  const out = await s.run({ [s.inputNames[0]]: x });
  const t = out[s.outputNames[0]];
  const emb = Float32Array.from(t.data as Float32Array);
  for (const k of Object.keys(out)) out[k].dispose();
  x.dispose();
  return emb;
}

scope.onmessage = (e) => {
  const req = e.data;
  if (req.type === 'prepare') {
    prepare(req.model).then(() => scope.postMessage({ type: 'ready' }), (err) => scope.postMessage({ type: 'error', id: 0, error: String(err && err.message || err) }));
    return;
  }
  const t0 = performance.now();
  embed(req.rgba).then(
    (emb) => scope.postMessage({ type: 'embedding', id: req.id, emb, ms: performance.now() - t0 }, [emb.buffer]),
    (err) => scope.postMessage({ type: 'error', id: req.id, error: String(err && err.message || err) }),
  );
};
