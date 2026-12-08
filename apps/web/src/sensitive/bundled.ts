/*
 * Modèle de floutage livré avec l'app (LAST-1736) : l'installeur Windows et l'APK l'embarquent, la coque le sert par le
 * protocole `lsmodel` (apps/tauri/src-tauri/src/models.rs). Lu ici, sur le fil de l'interface (une requête de travailleur
 * n'est pas toujours vue par la coque), puis confié au travailleur : ni téléchargement ni copie dans le cache du navigateur.
 * Sur le web, ou dans une app construite sans le modèle, rien : le modèle se télécharge comme avant (model.ts).
 */
import { isAndroidApp } from '../data/config';
import { fetchFirst } from '../ml/modelCache';
import { httpFetch } from '../data/network';

const PATH = '/sensitive/tinyclip40-vision-int8.onnx.gz';

/** Adresse du modèle embarqué selon la coque : Windows et Android `http://lsmodel.localhost`, macOS et Linux `lsmodel://`. */
export function bundledModelUrl(android = isAndroidApp(), desktop = '__TAURI_INTERNALS__' in globalThis, ua = navigator.userAgent): string | null {
  if (android || (desktop && /Windows/.test(ua))) return 'http://lsmodel.localhost' + PATH;
  if (desktop) return 'lsmodel://localhost' + PATH;
  return null;
}

let bundled: Promise<boolean> | null = null;

/** Le modèle est-il livré avec l'app ? (requête HEAD, sans lire le fichier côté page) */
export function hasBundledModel(): Promise<boolean> {
  const url = bundledModelUrl();
  if (!url) return Promise.resolve(false);
  bundled ??= httpFetch(url, { method: 'HEAD', mode: 'cors', credentials: 'omit' }).then((r) => r.ok, () => false);
  return bundled;
}

/** Modèle embarqué, décompressé (45 Mo), ou null s'il n'y en a pas. */
export async function loadBundledModel(): Promise<ArrayBuffer | null> {
  const url = bundledModelUrl();
  if (!url || !(await hasBundledModel())) return null;
  try { return await fetchFirst([url]); } catch { return null; }
}

/** Première catégorie activée : télécharge le modèle tout de suite, sauf s'il est livré avec l'app. */
export async function prefetchSensitiveModel(): Promise<void> {
  if (await hasBundledModel()) return;
  await (await import('./model')).loadSensitiveModel();
}
