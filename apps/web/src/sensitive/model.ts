/*
 * Fichier du modèle de floutage (LAST-1736) : encodeur d'image de TinyCLIP-ViT-40M-32 (Microsoft, licence MIT, poids
 * LAION-400M), extrait du modèle complet, MatMul quantifiés en int8 (45 Mo, 31 Mo compressé ; la convolution reste en float,
 * ConvInteger n'existant pas dans onnxruntime-web). Téléchargé seulement quand un
 * profil active l'option, puis gardé dans le cache du navigateur.
 *
 * Publié en pièce jointe de la release `models-sensitive-v1` du dépôt (workflow models.yml) et servi avec CORS par
 * laststream-edge sous /models/.
 */
import { cachedFile, fileIsCached, openModelCache, type Progress } from '../ml/modelCache';

export const MODEL_URLS: readonly string[] = ['https://app.laststream.app/models/sensitive/tinyclip40-vision-int8.onnx.gz'];
const CACHE = 'laststream-sensitive-v1';
const KEY = '/sensitive/tinyclip40-vision-int8.onnx';

export async function loadSensitiveModel(onProgress?: Progress): Promise<Uint8Array> {
  return new Uint8Array(await cachedFile(await openModelCache(CACHE), KEY, MODEL_URLS, onProgress));
}

export const sensitiveModelCached = (): Promise<boolean> => fileIsCached(CACHE, KEY);
