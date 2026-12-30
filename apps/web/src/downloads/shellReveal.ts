import { call, webviewOf } from './shellStore';

const REVEAL_TIMEOUT_MS = 5_000;

export async function revealShellDownloadFolder(): Promise<boolean> {
  try {
    const r = await call(await webviewOf(), 'download-folder-reveal', undefined, REVEAL_TIMEOUT_MS);
    return (r as Record<string, unknown> | null)?.ok === true;
  } catch {
    return false;
  }
}
