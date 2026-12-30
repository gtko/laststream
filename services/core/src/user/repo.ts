import type { ForumStore } from '../forum/store.js';
import type { AdminStore } from './admin-store.js';
import type { DeviceLoginStore } from './device-login/store.js';
import type { MetaStore } from './meta-store.js';
import type { PushStore } from './push/store.js';
import type { RecoStore } from './reco/store.js';
import type { EveningStore } from './social-evenings-store.js';
import type { SkipSegmentStore } from './skip-segments.js';
import type { SocialStore } from './social-store.js';
import type { SocialV2Store } from './social-v2-store.js';
import type { SocialV3Store } from './social-v3-store.js';
import type { UserStore } from './store.js';

export type AsyncRepo<T> = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [K in keyof T as T[K] extends (...args: any[]) => unknown ? K : never]: T[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<Awaited<R>>
    : never;
};

export type UserRepo = AsyncRepo<Omit<UserStore, 'transaction' | 'close'>>;

export type SkipRepo = AsyncRepo<Omit<SkipSegmentStore, 'close'>>;

export type SocialRepo = AsyncRepo<SocialStore>;

export type SocialV2Repo = AsyncRepo<SocialV2Store>;

export type SocialV3Repo = AsyncRepo<SocialV3Store>;

export type SocialEveningsRepo = AsyncRepo<EveningStore>;

export type AdminRepo = AsyncRepo<AdminStore>;

export type ForumRepo = AsyncRepo<ForumStore>;

export type MetaRepo = AsyncRepo<MetaStore>;

export type PushRepo = AsyncRepo<PushStore>;

export type RecoRepo = AsyncRepo<RecoStore>;

export type DeviceLoginRepo = AsyncRepo<DeviceLoginStore>;

export interface UserBackend {
  users(): UserRepo;
  skips(): SkipRepo;
  social(): SocialRepo;
  socialV2(): SocialV2Repo;
  socialV3(): SocialV3Repo;
  socialEvenings(): SocialEveningsRepo;
  admin(): AdminRepo;
  meta(): MetaRepo;
  forum(): ForumRepo;
  push(): PushRepo;
  reco(): RecoRepo;
  deviceLogin(): DeviceLoginRepo;
  hasData?(): boolean;
  close(): void;
}

export function asyncRepo<T extends object>(store: T): AsyncRepo<T> {
  const cache = new Map<string | symbol, unknown>();
  return new Proxy({} as AsyncRepo<T>, {
    get(_target, name) {
      if (name === 'then') return undefined;
      let wrapped = cache.get(name);
      if (wrapped === undefined) {
        wrapped = (...args: unknown[]): Promise<unknown> => {
          try {
            const method = (store as Record<string | symbol, unknown>)[name];
            if (typeof method !== 'function') throw new TypeError(`méthode inconnue : ${String(name)}`);
            return Promise.resolve((method as (...a: unknown[]) => unknown).apply(store, args));
          } catch (err) {
            return Promise.reject(err);
          }
        };
        cache.set(name, wrapped);
      }
      return wrapped;
    },
  });
}
