import { isAndroidApp } from '../data/config';
import { fetchFirst } from '../ml/modelCache';
import { httpFetch } from '../data/network';

const PATH = '/sensitive/tinyclip40-vision-int8.onnx.gz';

export function bundledModelUrl(android = isAndroidApp(), desktop = '__TAURI_INTERNALS__' in globalThis, ua = navigator.userAgent): string | null {
  if (android || (desktop && /Windows/.test(ua))) return 'http://lsmodel.localhost' + PATH;
  if (desktop) return 'lsmodel://localhost' + PATH;
  return null;
}

let bundled: Promise<boolean> | null = null;

export function hasBundledModel(): Promise<boolean> {
  const url = bundledModelUrl();
  if (!url) return Promise.resolve(false);
  bundled ??= httpFetch(url, { method: 'HEAD', mode: 'cors', credentials: 'omit' }).then((r) => r.ok, () => false);
  return bundled;
}

export async function loadBundledModel(): Promise<ArrayBuffer | null> {
  const url = bundledModelUrl();
  if (!url || !(await hasBundledModel())) return null;
  try { return await fetchFirst([url]); } catch { return null; }
}

export async function prefetchSensitiveModel(): Promise<void> {
  if (await hasBundledModel()) return;
  await (await import('./model')).loadSensitiveModel();
}
