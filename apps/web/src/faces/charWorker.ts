/*
 * Calcul des modèles de personnages (LAST-1719) hors de la page : une inférence DINOv2 prend 200 à 400 ms en WebAssembly,
 * elle figerait l'interface et la vidéo si elle tournait sur le fil principal. La page prépare les pixels (characters.ts),
 * le travailleur exécute les modèles et renvoie les sorties brutes. Les modèles viennent de Hugging Face à une révision
 * figée et sont gardés dans le cache du navigateur (ce ne sont pas des données personnelles).
 */
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import glueUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url';
import { DINO_URL, EMB_SIZE, HEAD_SIZE, HEADS_URL } from './charModel';

const CACHE = 'laststream-char-models-v1';

/** Modèle depuis le cache du navigateur, sinon téléchargé puis mis en cache. */
async function model(url: string): Promise<Uint8Array> {
  let cache: Cache | null = null;
  try { cache = await caches.open(CACHE); } catch (_) { cache = null; }
  const hit = cache ? await cache.match(url).catch(() => undefined) : undefined;
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!res.ok) throw new Error('model-http-' + res.status);
  const buf = await res.arrayBuffer();
  if (cache) await cache.put(url, new Response(buf.slice(0), { headers: { 'Content-Type': 'application/octet-stream' } })).catch(() => {});
  return new Uint8Array(buf);
}

let sessions: Promise<{ dino: ort.InferenceSession; heads: ort.InferenceSession }> | null = null;

function load() {
  if (!sessions) {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = { wasm: wasmUrl, mjs: glueUrl };
    sessions = (async () => {
      const [d, h] = await Promise.all([model(DINO_URL), model(HEADS_URL)]);
      const opts = { executionProviders: ['wasm'] };
      return { dino: await ort.InferenceSession.create(d, opts), heads: await ort.InferenceSession.create(h, opts) };
    })();
    sessions.catch(() => { sessions = null; });
  }
  return sessions;
}

interface Job { id: number; op: 'load' | 'embed' | 'heads'; data?: Float32Array }

self.onmessage = async (e: MessageEvent<Job>) => {
  const { id, op, data } = e.data;
  try {
    const s = await load();
    if (op === 'load') { self.postMessage({ id, ok: true }); return; }
    const session = op === 'embed' ? s.dino : s.heads;
    const side = op === 'embed' ? EMB_SIZE : HEAD_SIZE;
    const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', data as Float32Array, [1, 3, side, side]) });
    const t = out[session.outputNames[0]];
    const values = new Float32Array(t.data as Float32Array); // copie : la sortie peut être une vue sur la mémoire du moteur
    (self as unknown as Worker).postMessage({ id, ok: true, out: values, dims: t.dims }, [values.buffer]);
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && (err as Error).message || err) });
  }
};
