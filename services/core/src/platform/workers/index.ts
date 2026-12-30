import { createMemoryMetrics } from '../../metrics/memory.js';
import { withCacheMetrics } from '../../metrics/cache.js';
import type { Capabilities, Platform } from '../types.js';
import { type WorkerEnv, workersRuntimeEnv } from './env.js';
import { workersHttpClient } from './http-client.js';
import { createWorkersKvCache } from './kv-cache.js';
import { createKvCacheAdmin, createRemoteMetrics } from './metrics.js';
import { workersScheduler } from './scheduler.js';
import { createR2TvBlobs, refreshTvFromEnv } from './tv-store.js';
import { createR2MetaAdmin, createR2MetaBlobs, createR2RowBlobs } from './meta-blobs.js';
import { createR2AvatarAssets } from './avatar-assets.js';
import { createR2DemoMedia } from './demo-media.js';
import { platformInstalled, setPlatform } from '../index.js';
import { createWorkersUiAssets } from './ui-assets.js';
import { createDurableObjectPartyBackend } from './party-backend.js';
import { createDurableObjectRemoteBackend } from './remote-backend.js';
import { createDurableObjectUserBackend } from './user-backend.js';

export { runInRequest } from './scheduler.js';
export { type WorkerEnv } from './env.js';
export { createWorkersTvAdmin, refreshTvFromEnv } from './tv-store.js';
export { refreshRowsFromEnv } from './rows-refresh.js';
export { prewarmMetaFromEnv } from './meta-prewarm-refresh.js';
export { UserStoreDO } from './user-store-do.js';
export { PartyRoom } from './party-room.js';
export { RemoteRoom } from './remote-room.js';
export { Metrics } from './metrics-do.js';

const workersCapabilities: Capabilities = { thumbs: false, skipDetect: false, tvHls: false, sharedState: true };

export function ensureWorkersPlatform(env: WorkerEnv): void {
  if (!platformInstalled()) setPlatform(createWorkersPlatform(env));
}

export function createWorkersPlatform(env: WorkerEnv): Platform {
  const metrics = env.METRICS === undefined ? createMemoryMetrics() : createRemoteMetrics(env.METRICS, (work) => workersScheduler.background(work));
  return {
    env: workersRuntimeEnv(env),
    http: workersHttpClient,
    scheduler: workersScheduler,
    capabilities: workersCapabilities,
    createKvCache: (namespace) => withCacheMetrics(createWorkersKvCache(env.CACHE, namespace), namespace, metrics.sink),
    metrics,
    ...(env.METRICS === undefined ? {} : { cacheAdmin: createKvCacheAdmin(env.CACHE, env.METRICS) }),
    createUserBackend: () => createDurableObjectUserBackend(env.USER_STORE),
    createPartyBackend: () => createDurableObjectPartyBackend(env.PARTY_ROOM),
    ...(env.REMOTE_ROOM === undefined ? {} : { createRemoteBackend: () => createDurableObjectRemoteBackend(env.REMOTE_ROOM as NonNullable<WorkerEnv['REMOTE_ROOM']>) }),
    uiAssets: createWorkersUiAssets(env.ASSETS),
    metaBlobs: env.META === undefined ? undefined : createR2MetaBlobs(env.META),
    metaAdmin: env.META === undefined ? undefined : createR2MetaAdmin(env.META),
    avatarAssets: env.AVATARS === undefined ? undefined : createR2AvatarAssets(env.AVATARS),
    demoMedia: env.DEMO_MEDIA === undefined ? undefined : createR2DemoMedia(env.DEMO_MEDIA, (input, init) => workersHttpClient.fetch(input, init)),
    rowBlobs: env.META === undefined ? undefined : createR2RowBlobs(env.META),
    tvStore:
      env.TV === undefined
        ? undefined
        : { blobs: createR2TvBlobs(env.TV), requestRefresh: () => workersScheduler.background(refreshTvFromEnv(env, { probe: false })) },
  };
}
