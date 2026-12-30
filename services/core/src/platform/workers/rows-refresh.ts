import { secretFromEnv } from '../../config/secret.js';
import type { AppDeps } from '../../deps.js';
import { createLtContext } from '../../lt/context.js';
import { refreshRows, type RowStatus } from '../../lt/rows.js';
import { runtimeEnv } from '../index.js';
import type { WorkerEnv } from './env.js';
import { createR2RowBlobs } from './meta-blobs.js';

export interface RowsRefreshOptions {
  fetch?: typeof fetch;
  token?: string;
  secret?: string;
}

export async function refreshRowsFromEnv(env: WorkerEnv, options: RowsRefreshOptions = {}): Promise<Record<string, RowStatus> | undefined> {
  const bucket = env.META;
  if (bucket === undefined) return undefined;
  try {
    const token = options.token ?? runtimeEnv().get('TMDB_TOKEN')?.trim();
    if (!token) {
      console.warn('[lt][rows] TMDB_TOKEN absent : rangées d\'accueil non précalculées');
      return undefined;
    }
    const secret = options.secret ?? secretFromEnv();
    if (secret === undefined) return undefined;
    const deps: AppDeps = { secret, allowPlain: false, fetch: options.fetch };
    return await refreshRows({ ctx: createLtContext(deps), blobs: createR2RowBlobs(bucket), now: () => Date.now() }, token);
  } catch (err) {
    console.error('[lt][rows] reconstruction échouée', err instanceof Error ? err.name : 'inconnue');
    return undefined;
  }
}
