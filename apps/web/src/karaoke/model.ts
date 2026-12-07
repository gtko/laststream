/*
 * Fichiers du modèle d'alignement : NeMo Conformer-CTC small, anglais, quantifié en int8 (NVIDIA, licence CC-BY-4.0,
 * conversion ONNX de sherpa-onnx). Téléchargé une seule fois, au premier usage, puis gardé dans le cache du navigateur
 * (Cache Storage, qui survit aux redémarrages, aussi dans la WebView Android et Windows). Une version compressée (.gz,
 * 19 Mo au lieu de 46) est essayée d'abord ; elle est décompressée sur l'appareil.
 */
import { cachedFile, fileIsCached, openModelCache, type Progress } from '../ml/modelCache';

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

/** Modèle (octets ONNX) et table des jetons ; téléchargés au premier appel, ensuite lus dans le cache. */
export async function loadModelFiles(source: ModelSource, onProgress?: Progress): Promise<{ model: Uint8Array; tokens: string }> {
  const cache = await openModelCache(CACHE);
  const [model, tokens] = await Promise.all([
    cachedFile(cache, KEY_MODEL, source.model, onProgress),
    cachedFile(cache, KEY_TOKENS, source.tokens),
  ]);
  return { model: new Uint8Array(model), tokens: new TextDecoder().decode(tokens) };
}

/** Le modèle est-il déjà sur l'appareil ? (pour annoncer ou non un téléchargement) */
export const modelIsCached = (): Promise<boolean> => fileIsCached(CACHE, KEY_MODEL);
