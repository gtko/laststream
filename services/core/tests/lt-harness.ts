import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { closeApp, createApp } from '../src/app.js';
import type { AppDeps } from '../src/deps.js';
import { DEFAULT_USER_RATE_LIMITS, SECRET, type RunningApp } from './harness-core.js';
import { serveApp } from './serve.js';

export * from './harness-core.js';

export async function startApp(options: {
  fetch?: typeof fetch;
  lookupHost?: (h: string) => Promise<readonly string[]>;
  allowPlain?: boolean;
  userDbPath?: string;
  userRateLimits?: Partial<{ read: number; write: number; sensitive: number; loginPerUsername: number; authPerIp: number }>;
  skipDetect?: AppDeps['skipDetect'];
  thumbs?: AppDeps['thumbs'];
  extra?: Partial<AppDeps>;
}): Promise<RunningApp> {
  const app = createApp({
    secret: SECRET,
    allowPlain: options.allowPlain ?? false,
    fetch: options.fetch,
    lookupHost: options.lookupHost,
    userDbPath: options.userDbPath ?? ':memory:',
    userRateLimits: options.userRateLimits ?? DEFAULT_USER_RATE_LIMITS,
    skipDetect: options.skipDetect,
    thumbs: options.thumbs ?? { ffmpeg: null },
    ...options.extra,
  });
  const server: Server = serveApp(app);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => {
          closeApp(app);
          if (err) reject(err);
          else resolve();
        });
      }),
  };
}

export function chunkLetter(system: string): string {
  const angle = /Angle : (.*)\.$/.exec(system)?.[1] ?? '';
  if (angle.startsWith('titres très proches')) return 'A';
  if (angle.startsWith('titres proches')) return 'B';
  if (angle.startsWith('découvertes')) return 'C';
  if (angle.startsWith('classiques')) return 'D';
  return 'E';
}

export function askedCount(system: string): number {
  return Number(/Donne exactement (\d+) titres/.exec(system)?.[1] ?? 0);
}
