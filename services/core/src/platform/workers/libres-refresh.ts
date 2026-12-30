import { createLibres } from '../../lt/libres.js';
import type { WorkerEnv } from './env.js';
import { createR2RowBlobs } from './meta-blobs.js';

export const LIBRES_CRON = '23 4 * * *';

export async function refreshLibresFromEnv(env: WorkerEnv, options: { fetch?: typeof fetch } = {}): Promise<'written' | 'fresh' | 'failed' | undefined> {
  const bucket = env.META;
  if (bucket === undefined) return undefined;
  const service = createLibres({
    store: createR2RowBlobs(bucket),
    fetch: options.fetch ?? ((input, init) => fetch(input, init)),
    now: () => Date.now(),
    background: () => undefined,
  });
  return await service.refresh();
}
