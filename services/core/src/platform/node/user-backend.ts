import { ForumStore } from '../../forum/store.js';
import { AdminStore } from '../../user/admin-store.js';
import { DeviceLoginStore } from '../../user/device-login/store.js';
import { MetaStore } from '../../user/meta-store.js';
import { PushStore } from '../../user/push/store.js';
import { RecoStore } from '../../user/reco/store.js';
import { existsSync } from 'node:fs';
import { asyncRepo, type UserBackend } from '../../user/repo.js';
import { EveningStore } from '../../user/social-evenings-store.js';
import { SkipSegmentStore } from '../../user/skip-segments.js';
import { SocialStore } from '../../user/social-store.js';
import { SocialV2Store } from '../../user/social-v2-store.js';
import { SocialV3Store } from '../../user/social-v3-store.js';
import { UserStore } from '../../user/store.js';
import { openUserDb, userDbPath } from './user-db.js';

/** Stores ouverts sur la base Node. */
interface NodeStores {
  users: UserStore;
  skips: SkipSegmentStore;
  social: SocialStore;
  socialV2: SocialV2Store;
  socialV3: SocialV3Store;
  socialEvenings: EveningStore;
  admin: AdminStore;
  meta: MetaStore;
  forum: ForumStore;
  push: PushStore;
  reco: RecoStore;
  deviceLogin: DeviceLoginStore;
  close(): void;
}

/**
 * Dépôts Node : une seule base node:sqlite (fichier LASTADDON_DATA_DIR/laststream.db, ou `path`), ouverte au premier
 * appel — une application sans routes /user ni segments de saut n'écrit jamais de fichier.
 */
export function createNodeUserBackend(options: { path?: string } = {}): UserBackend {
  let stores: NodeStores | undefined;
  const open = () => {
    if (stores === undefined) {
      const db = openUserDb(options.path ?? userDbPath());
      stores = {
        users: new UserStore(db),
        skips: new SkipSegmentStore(db),
        social: new SocialStore(db),
        socialV2: new SocialV2Store(db),
        socialV3: new SocialV3Store(db),
        socialEvenings: new EveningStore(db),
        admin: new AdminStore(db),
        meta: new MetaStore(db),
        forum: new ForumStore(db),
        push: new PushStore(db),
        reco: new RecoStore(db),
        deviceLogin: new DeviceLoginStore(db),
        close: () => db.close(),
      };
    }
    return stores;
  };
  let users: ReturnType<typeof asyncRepo<UserStore>> | undefined;
  let skips: ReturnType<typeof asyncRepo<SkipSegmentStore>> | undefined;
  let social: ReturnType<typeof asyncRepo<SocialStore>> | undefined;
  let socialV2: ReturnType<typeof asyncRepo<SocialV2Store>> | undefined;
  let socialV3: ReturnType<typeof asyncRepo<SocialV3Store>> | undefined;
  let socialEvenings: ReturnType<typeof asyncRepo<EveningStore>> | undefined;
  let admin: ReturnType<typeof asyncRepo<AdminStore>> | undefined;
  let meta: ReturnType<typeof asyncRepo<MetaStore>> | undefined;
  let forum: ReturnType<typeof asyncRepo<ForumStore>> | undefined;
  let push: ReturnType<typeof asyncRepo<PushStore>> | undefined;
  let reco: ReturnType<typeof asyncRepo<RecoStore>> | undefined;
  let deviceLogin: ReturnType<typeof asyncRepo<DeviceLoginStore>> | undefined;
  return {
    users: () => (users ??= asyncRepo(open().users)),
    skips: () => (skips ??= asyncRepo(open().skips)),
    social: () => (social ??= asyncRepo(open().social)),
    socialV2: () => (socialV2 ??= asyncRepo(open().socialV2)),
    socialV3: () => (socialV3 ??= asyncRepo(open().socialV3)),
    socialEvenings: () => (socialEvenings ??= asyncRepo(open().socialEvenings)),
    admin: () => (admin ??= asyncRepo(open().admin)),
    meta: () => (meta ??= asyncRepo(open().meta)),
    forum: () => (forum ??= asyncRepo(open().forum)),
    push: () => (push ??= asyncRepo(open().push)),
    reco: () => (reco ??= asyncRepo(open().reco)),
    deviceLogin: () => (deviceLogin ??= asyncRepo(open().deviceLogin)),
    hasData: () => stores !== undefined || existsSync(options.path ?? userDbPath()),
    close: () => {
      stores?.close();
      stores = undefined;
      users = undefined;
      skips = undefined;
      social = undefined;
      socialV2 = undefined;
      socialV3 = undefined;
      socialEvenings = undefined;
      admin = undefined;
      meta = undefined;
      forum = undefined;
      push = undefined;
      reco = undefined;
      deviceLogin = undefined;
    },
  };
}
