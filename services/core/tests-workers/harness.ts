import type { ExecutionContext } from '@cloudflare/workers-types';
import { env } from 'cloudflare:workers';
import { closeApp, createApp } from '../src/app.js';
import type { AppDeps } from '../src/deps.js';
import type { App } from '../src/http/app-env.js';
import { runInRequest } from '../src/platform/workers/scheduler.js';
import { createDurableObjectUserBackend } from '../src/platform/workers/user-backend.js';
import type { WorkerEnv } from '../src/platform/workers/env.js';
import { DEFAULT_USER_RATE_LIMITS, SECRET, type RunningApp } from '../tests/harness-core.js';

export * from '../tests/harness-core.js';

/**
 * Harnais Workers : même interface que tests/lt-harness.ts, mais l'application est câblée sur un Durable Object SQLite
 * (un objet neuf par application, donc une base vide) et appelée sans réseau. Les requêtes `fetch` vers l'adresse
 * factice d'une application sont routées vers elle ; les autres passent au `fetch` réel.
 */
const apps = new Map<string, { app: App; pending: Promise<unknown>[] }>();
const realFetch = globalThis.fetch.bind(globalThis);
let counter = 0;

globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
  const request = new Request(input, init);
  const entry = apps.get(new URL(request.url).origin);
  if (entry === undefined) return realFetch(request);
  const ctx: ExecutionContext = {
    waitUntil(promise: Promise<unknown>): void {
      entry.pending.push(Promise.resolve(promise).catch(() => undefined));
    },
    passThroughOnException(): void {
      // no-op en tests
    },
    props: {},
  };
  return runInRequest(ctx, () => Promise.resolve(entry.app.fetch(request, { clientIp: '203.0.113.7' }, ctx)));
}) as typeof fetch;

/** Démarre l'application (options de tests Node reprises ; celles propres à l'hôte local sont sans objet). */
export function startApp(options: {
  fetch?: typeof fetch;
  lookupHost?: (h: string) => Promise<readonly string[]>;
  allowPlain?: boolean;
  userDbPath?: string;
  userRateLimits?: Partial<{ read: number; write: number; sensitive: number; loginPerUsername: number; authPerIp: number }>;
  skipDetect?: AppDeps['skipDetect'];
  thumbs?: AppDeps['thumbs'];
  /** Dépendances supplémentaires (administration : métriques, caches, TV, salons, limites). */
  extra?: Partial<AppDeps>;
}): Promise<RunningApp> {
  const baseUrl = `http://app-${++counter}.test`;
  const app = createApp({
    secret: SECRET,
    allowPlain: options.allowPlain ?? false,
    fetch: options.fetch,
    lookupHost: options.lookupHost,
    userRateLimits: options.userRateLimits ?? DEFAULT_USER_RATE_LIMITS,
    userBackend: createDurableObjectUserBackend((env as unknown as WorkerEnv).USER_STORE, `test-${crypto.randomUUID()}`),
    ...options.extra,
  });
  const pending: Promise<unknown>[] = [];
  apps.set(baseUrl, { app, pending });
  return Promise.resolve({
    baseUrl,
    close: async () => {
      apps.delete(baseUrl);
      closeApp(app);
      while (pending.length > 0) {
        const batch = pending.splice(0);
        await Promise.allSettled(batch);
      }
    },
  });
}
