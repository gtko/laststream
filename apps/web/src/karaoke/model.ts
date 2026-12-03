/*
 * Fichiers du modèle d'alignement : NeMo Conformer-CTC small, anglais, quantifié en int8 (NVIDIA, licence CC-BY-4.0,
 * conversion ONNX de sherpa-onnx). Téléchargé une seule fois, au premier usage, puis gardé dans le cache du navigateur
 * (Cache Storage, qui survit aux redémarrages, aussi dans la WebView Android et Windows). Une version compressée (.gz,
 * 19 Mo au lieu de 46) est essayée d'abord ; elle est décompressée sur l'appareil.
 */

export interface ModelSource {
  /** Adresses du modèle, essayées dans l'ordre (« .gz » : compressé). */
  model: readonly string[];
  tokens: readonly string[];
}

const HF = 'https://huggingface.co/csukuangfj/sherpa-onnx-nemo-ctc-en-conformer-small/resolve/main/';
export const MODEL_SOURCE: ModelSource = {
  model: ['https://app.laststream.app/models/karaoke/ctc-en-small-int8.onnx.gz', HF + 'model.int8.onnx'],
  tokens: ['https://app.laststream.app/models/karaoke/tokens.txt', HF + 'tokens.txt'],
};
const CACHE = 'laststream-karaoke-v1';
/** Clé fixe dans le cache, quelle que soit l'adresse qui a servi. */
const KEY_MODEL = '/karaoke/model.onnx';
const KEY_TOKENS = '/karaoke/tokens.txt';

type Progress = (loaded: number, total: number) => void;

async function openCache(): Promise<Cache | null> {
  try { return typeof caches === 'undefined' ? null : await caches.open(CACHE); } catch { return null; }
}

/** Lit la réponse en comptant les octets reçus ; décompresse si l'adresse finit par « .gz ». */
async function readBody(res: Response, url: string, onProgress?: Progress): Promise<ArrayBuffer> {
  const total = Number(res.headers.get('content-length')) || 0;
  let loaded = 0;
  const counted = res.body
    ? res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, ctl) { loaded += chunk.byteLength; onProgress?.(loaded, total); ctl.enqueue(chunk); },
    }))
    : null;
  if (!counted) return res.arrayBuffer();
  const body = url.endsWith('.gz') ? counted.pipeThrough(new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>) : counted;
  return new Response(body).arrayBuffer();
}

async function fetchFirst(urls: readonly string[], onProgress?: Progress): Promise<ArrayBuffer> {
  let last: unknown = new Error('model_no_source');
  for (const url of urls) {
    try {
      const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) throw new Error('model_http_' + res.status);
      return await readBody(res, url, onProgress);
    } catch (err) {
      last = err;
    }
  }
  throw last;
}

async function cached(cache: Cache | null, key: string, urls: readonly string[], onProgress?: Progress): Promise<ArrayBuffer> {
  const hit = cache ? await cache.match(key).catch(() => undefined) : undefined;
  if (hit) return hit.arrayBuffer();
  const buf = await fetchFirst(urls, onProgress);
  if (cache) await cache.put(key, new Response(buf.slice(0))).catch(() => undefined);
  return buf;
}

/** Modèle (octets ONNX) et table des jetons ; téléchargés au premier appel, ensuite lus dans le cache. */
export async function loadModelFiles(source: ModelSource, onProgress?: Progress): Promise<{ model: Uint8Array; tokens: string }> {
  const cache = await openCache();
  const [model, tokens] = await Promise.all([
    cached(cache, KEY_MODEL, source.model, onProgress),
    cached(cache, KEY_TOKENS, source.tokens),
  ]);
  return { model: new Uint8Array(model), tokens: new TextDecoder().decode(tokens) };
}

/** Le modèle est-il déjà sur l'appareil ? (pour annoncer ou non un téléchargement) */
export async function modelIsCached(): Promise<boolean> {
  const cache = await openCache();
  return !!cache && !!(await cache.match(KEY_MODEL).catch(() => undefined));
}
