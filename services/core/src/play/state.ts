import { platform, sharedKvCache } from '../platform/index.js';
import { TorrentCache } from '../torrent/fetch-torrent.js';
import { PackStore } from './packs.js';

export interface PlayState {
  packStore: PackStore;
  torrentCache: TorrentCache;
}

let shared: PlayState | undefined;

export function defaultPlayState(): PlayState {
  shared ??= {
    packStore: new PackStore({ kv: sharedKvCache('packs'), background: (work) => platform().scheduler.background(work) }),
    torrentCache: new TorrentCache({ kv: sharedKvCache('torrents') }),
  };
  return shared;
}
