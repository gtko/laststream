import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { closeApp, createApp } from '../src/app.js';
import type { AppDeps } from '../src/deps.js';
import { DEFAULT_USER_RATE_LIMITS, SECRET, type RunningApp } from './harness-core.js';
import { serveApp } from './serve.js';

export * from './harness-core.js';

/** Démarre l'application sur un port libre. */
export async function startApp(options: {
  fetch?: typeof fetch;
  lookupHost?: (h: string) => Promise<readonly string[]>;
  allowPlain?: boolean;
  /** Base des données utilisateur : ':memory:' par défaut (jamais de fichier dans le projet pendant les tests). */
  userDbPath?: string;
  /** Limites /user/* par minute : élevées par défaut, pour que les tests fonctionnels ne soient pas bridés. */
  userRateLimits?: Partial<{ read: number; write: number; sensitive: number; loginPerUsername: number; authPerIp: number }>;
  /** Détection automatique des segments de saut (binaires, URL locales autorisées, budget). */
  skipDetect?: AppDeps['skipDetect'];
  /** Miniatures de la barre (ffmpeg, cache, origines locales de test). */
  thumbs?: AppDeps['thumbs'];
  /** Dépendances supplémentaires (administration : métriques, caches, TV, salons, limites). */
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

/**
 * Lettre d'un lot de recommandations (appels parallèles au modèle, un par angle) : A à E selon l'angle du prompt.
 * Les réponses simulées s'en servent pour que chaque lot propose des titres distincts (« Film A001 », « Film B001 »…).
 */
export function chunkLetter(system: string): string {
  const angle = /Angle : (.*)\.$/.exec(system)?.[1] ?? '';
  if (angle.startsWith('titres très proches')) return 'A';
  if (angle.startsWith('titres proches')) return 'B';
  if (angle.startsWith('découvertes')) return 'C';
  if (angle.startsWith('classiques')) return 'D';
  return 'E';
}

/** Nombre de titres demandés au modèle dans un prompt système (« Donne exactement N titres »). */
export function askedCount(system: string): number {
  return Number(/Donne exactement (\d+) titres/.exec(system)?.[1] ?? 0);
}
