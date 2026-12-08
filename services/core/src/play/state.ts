import { platform, sharedKvCache } from '../platform/index.js';
import { TorrentCache } from '../torrent/fetch-torrent.js';
import { PackStore } from './packs.js';

/**
 * État partagé de /stream, par processus : fichiers des packs déjà vus et octets des .torrent privés (par guid).
 * Sous Workers (`capabilities.sharedState`), chaque élément a un second niveau dans le KV partagé.
 */
export interface PlayState {
  packStore: PackStore;
  /** Cache des .torrent lus à l'affichage ; seuls les octets d'un torrent privé y sont gardés. */
  torrentCache: TorrentCache;
}

let shared: PlayState | undefined;

/**
 * État du processus, créé au premier appel (la plateforme doit être installée). `torrentCache` : cache des .torrent
 * (TTL 6 h), rempli à l'affichage des flux et relu par /play pour les torrents privés.
 */
export function defaultPlayState(): PlayState {
  shared ??= {
    packStore: new PackStore({ kv: sharedKvCache('packs'), background: (work) => platform().scheduler.background(work) }),
    torrentCache: new TorrentCache({ kv: sharedKvCache('torrents') }),
  };
  return shared;
}
