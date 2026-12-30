import { cachedFile, fileIsCached, openModelCache, type Progress } from '../ml/modelCache';

export interface ModelSource {
  model: readonly string[];
  tokens: readonly string[];
}

const HF = 'https://huggingface.co/csukuangfj/sherpa-onnx-nemo-ctc-en-conformer-small/resolve/main/';
export const MODEL_SOURCE: ModelSource = {
  model: ['https://app.laststream.app/models/karaoke/ctc-en-small-int8.onnx.gz', HF + 'model.int8.onnx'],
  tokens: ['https://app.laststream.app/models/karaoke/tokens.txt', HF + 'tokens.txt'],
};
const CACHE = 'laststream-karaoke-v1';
const KEY_MODEL = '/karaoke/model.onnx';
const KEY_TOKENS = '/karaoke/tokens.txt';

export async function loadModelFiles(source: ModelSource, onProgress?: Progress): Promise<{ model: Uint8Array; tokens: string }> {
  const cache = await openModelCache(CACHE);
  const [model, tokens] = await Promise.all([
    cachedFile(cache, KEY_MODEL, source.model, onProgress),
    cachedFile(cache, KEY_TOKENS, source.tokens),
  ]);
  return { model: new Uint8Array(model), tokens: new TextDecoder().decode(tokens) };
}

export const modelIsCached = (): Promise<boolean> => fileIsCached(CACHE, KEY_MODEL);
