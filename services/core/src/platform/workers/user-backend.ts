import type { DurableObjectNamespace, DurableObjectStub } from '@cloudflare/workers-types';
import type { AdminRepo, DeviceLoginRepo, ForumRepo, MetaRepo, PushRepo, RecoRepo, SkipRepo, SocialEveningsRepo, SocialRepo, SocialV2Repo, SocialV3Repo, UserBackend, UserRepo } from '../../user/repo.js';
import type { UserStoreDO } from './user-store-do.js';

/** Nom du Durable Object global des données utilisateur. */
export const USER_STORE_NAME = 'users';

/** Store visé par un dépôt distant : nom de la méthode RPC du Durable Object qui l'appelle. */
type RemoteKind = 'user' | 'skip' | 'social' | 'socialV2' | 'socialV3' | 'socialEvenings' | 'admin' | 'meta' | 'forum' | 'push' | 'reco' | 'deviceLogin';

const RPC: Record<RemoteKind, (stub: DurableObjectStub<UserStoreDO>, name: string, args: unknown[]) => Promise<unknown>> = {
  user: async (stub, name, args) => await stub.user(name, args),
  skip: async (stub, name, args) => await stub.skip(name, args),
  social: async (stub, name, args) => await stub.social(name, args),
  socialV2: async (stub, name, args) => await stub.socialV2(name, args),
  socialV3: async (stub, name, args) => await stub.socialV3(name, args),
  socialEvenings: async (stub, name, args) => await stub.socialEvenings(name, args),
  admin: async (stub, name, args) => await stub.manage(name, args),
  meta: async (stub, name, args) => await stub.meta(name, args),
  forum: async (stub, name, args) => await stub.forum(name, args),
  push: async (stub, name, args) => await stub.push(name, args),
  reco: async (stub, name, args) => await stub.reco(name, args),
  deviceLogin: async (stub, name, args) => await stub.deviceLogin(name, args),
};

/** Dépôt dont chaque méthode est un appel RPC vers le Durable Object (`kind` : store visé). */
function remoteRepo<R>(stub: () => DurableObjectStub<UserStoreDO>, kind: RemoteKind): R {
  const cache = new Map<string, unknown>();
  const rpc = RPC[kind];
  return new Proxy({} as R & object, {
    get(_target, name) {
      // Un dépôt n'est jamais « thenable ».
      if (typeof name !== 'string' || name === 'then') return undefined;
      let call = cache.get(name);
      if (call === undefined) {
        // async/await : l'erreur du DO est portée par cette Promise (une RpcPromise rejetée non attendue serait « non gérée »).
        call = (...args: unknown[]): Promise<unknown> => rpc(stub(), name, args);
        cache.set(name, call);
      }
      return call;
    },
  }) as R;
}

/** Données utilisateur d'un Worker : un Durable Object SQLite global, appelé en RPC. */
export function createDurableObjectUserBackend(
  namespace: DurableObjectNamespace<UserStoreDO>,
  name: string = USER_STORE_NAME,
): UserBackend {
  const stub = (): DurableObjectStub<UserStoreDO> => namespace.getByName(name);
  const users = remoteRepo<UserRepo>(stub, 'user');
  const skips = remoteRepo<SkipRepo>(stub, 'skip');
  const social = remoteRepo<SocialRepo>(stub, 'social');
  const socialV2 = remoteRepo<SocialV2Repo>(stub, 'socialV2');
  const socialV3 = remoteRepo<SocialV3Repo>(stub, 'socialV3');
  const socialEvenings = remoteRepo<SocialEveningsRepo>(stub, 'socialEvenings');
  const admin = remoteRepo<AdminRepo>(stub, 'admin');
  const meta = remoteRepo<MetaRepo>(stub, 'meta');
  const forum = remoteRepo<ForumRepo>(stub, 'forum');
  const push = remoteRepo<PushRepo>(stub, 'push');
  const reco = remoteRepo<RecoRepo>(stub, 'reco');
  const deviceLogin = remoteRepo<DeviceLoginRepo>(stub, 'deviceLogin');
  return {
    users: () => users,
    skips: () => skips,
    social: () => social,
    socialV2: () => socialV2,
    socialV3: () => socialV3,
    socialEvenings: () => socialEvenings,
    admin: () => admin,
    meta: () => meta,
    forum: () => forum,
    push: () => push,
    reco: () => reco,
    deviceLogin: () => deviceLogin,
    close: () => undefined,
  };
}
