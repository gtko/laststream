/*
 * Calcul des modèles de personnages (LAST-1719) hors de la page : une inférence DINOv2 prend 200 à 400 ms en WebAssembly,
 * elle figerait l'interface et la vidéo si elle tournait sur le fil principal. La page prépare les pixels (characters.ts),
 * le travailleur exécute les modèles et renvoie les sorties brutes. La page lui transmet les octets des deux modèles
 * (téléchargés par characters.ts) : le travailleur ne touche pas au réseau.
 */
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import glueUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url';
import { EMB_SIZE, HEAD_SIZE } from './charModel';

let sessions: Promise<{ dino: ort.InferenceSession; heads: ort.InferenceSession }> | null = null;

interface Models { dino: ArrayBuffer; heads: ArrayBuffer }

function load(models?: Models) {
  if (!sessions) {
    if (!models) return Promise.reject(new Error('char-models-missing'));
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = { wasm: wasmUrl, mjs: glueUrl };
    sessions = (async () => {
      const [d, h] = [new Uint8Array(models.dino), new Uint8Array(models.heads)];
      const opts = { executionProviders: ['wasm'] };
      return { dino: await ort.InferenceSession.create(d, opts), heads: await ort.InferenceSession.create(h, opts) };
    })();
    sessions.catch(() => { sessions = null; });
  }
  return sessions;
}

interface Job { id: number; op: 'load' | 'embed' | 'heads'; data?: Float32Array; models?: Models }

self.onmessage = async (e: MessageEvent<Job>) => {
  const { id, op, data, models } = e.data;
  try {
    const s = await load(models);
    if (op === 'load') { self.postMessage({ id, ok: true }); return; }
    const session = op === 'embed' ? s.dino : s.heads;
    const side = op === 'embed' ? EMB_SIZE : HEAD_SIZE;
    const [inName] = session.inputNames;
    const [outName] = session.outputNames;
    if (!inName || !outName) throw new Error('model_io');
    const out = await session.run({ [inName]: new ort.Tensor('float32', data as Float32Array, [1, 3, side, side]) });
    const t = out[outName];
    if (!t) throw new Error('model_io');
    const values = new Float32Array(t.data as Float32Array); // copie : la sortie peut être une vue sur la mémoire du moteur
    (self as unknown as Worker).postMessage({ id, ok: true, out: values, dims: t.dims }, [values.buffer]);
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && (err as Error).message || err) });
  }
};
