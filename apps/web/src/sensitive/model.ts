import { cachedFile, fileIsCached, openModelCache, type Progress } from '../ml/modelCache';

export const MODEL_URLS: readonly string[] = ['https://app.laststream.app/models/sensitive/tinyclip40-vision-int8.onnx.gz'];
const CACHE = 'laststream-sensitive-v1';
const KEY = '/sensitive/tinyclip40-vision-int8.onnx';

export async function loadSensitiveModel(onProgress?: Progress): Promise<Uint8Array> {
  return new Uint8Array(await cachedFile(await openModelCache(CACHE), KEY, MODEL_URLS, onProgress));
}

export const sensitiveModelCached = (): Promise<boolean> => fileIsCached(CACHE, KEY);
