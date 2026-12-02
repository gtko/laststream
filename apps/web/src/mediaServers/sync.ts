/* Mise à jour des index : à l'ajout d'un serveur, à la demande (« Actualiser »), et d'elle-même au démarrage quand l'index a
 * plus de 12 h. Un serveur injoignable garde son dernier index (le film reste proposé ; la lecture dira s'il répond). */
import { folderBase, indexFolder, scanFolder } from './folder';
import { scanJellyfin } from './jellyfin';
import { davRelay, scanDav } from './webdav';
import { scanDebrid, withDebridRefs } from './debridLibrary';
import { kodiRelay, scanKodi } from './kodi';
import { ftpRelay, scanFtp } from './ftp';
import { plexReachable, scanPlex } from './plex';
import { getIndex, getServers, saveIndex, updateServer } from './store';
import type { MediaServer, ServerIndex } from './types';

const STALE_MS = 12 * 3600_000;

export interface SyncProgress { serverId: string; phase: 'scan' | 'match'; done: number; total?: number }

const running = new Map<string, Promise<ServerIndex>>();

export function isSyncing(serverId: string): boolean { return running.has(serverId); }

async function build(server: MediaServer, onProgress?: (p: SyncProgress) => void): Promise<ServerIndex> {
  const at = Date.now();
  if (server.kind === 'plex') {
    // L'adresse qui répond peut changer (à la maison, en déplacement) : réessayée à chaque mise à jour.
    const uris = server.uris?.length ? server.uris : [server.url];
    const url = await plexReachable(uris, server.token);
    if (url !== server.url) { updateServer(server.id, { url }); server = { ...server, url }; }
    const { titles } = await scanPlex(server, (done) => onProgress?.({ serverId: server.id, phase: 'scan', done }));
    return { serverId: server.id, at, titles };
  }
  if (server.kind === 'jellyfin' || server.kind === 'emby') {
    const { titles } = await scanJellyfin(server, (done) => onProgress?.({ serverId: server.id, phase: 'scan', done }));
    return { serverId: server.id, at, titles };
  }
  if (server.kind === 'kodi') {
    const { titles } = await scanKodi(server, (done) => onProgress?.({ serverId: server.id, phase: 'scan', done }));
    void kodiRelay(server);
    return { serverId: server.id, at, titles };
  }
  if (server.kind === 'ftp') {
    onProgress?.({ serverId: server.id, phase: 'scan', done: 0 });
    const { files, nfos } = await scanFtp(server);
    onProgress?.({ serverId: server.id, phase: 'match', done: 0, total: files.length });
    const { titles, unmatched } = await indexFolder(files, nfos, server.overrides ?? {}, undefined, (done, total) => onProgress?.({ serverId: server.id, phase: 'match', done, total }));
    void ftpRelay(server);
    return { serverId: server.id, at, titles, unmatched };
  }
  if (server.kind === 'webdav') {
    const { files, nfos } = await scanDav(server, (done) => onProgress?.({ serverId: server.id, phase: 'scan', done }));
    onProgress?.({ serverId: server.id, phase: 'match', done: 0, total: files.length });
    const { titles, unmatched } = await indexFolder(files, nfos, server.overrides ?? {}, undefined, (done, total) => onProgress?.({ serverId: server.id, phase: 'match', done, total }));
    void davRelay(server);
    return { serverId: server.id, at, titles, unmatched };
  }
  if (server.kind === 'debrid') {
    const files = await scanDebrid(server, (done) => onProgress?.({ serverId: server.id, phase: 'scan', done }));
    onProgress?.({ serverId: server.id, phase: 'match', done: 0, total: files.length });
    const { titles, unmatched } = await indexFolder(files, {}, server.overrides ?? {}, undefined, (done, total) => onProgress?.({ serverId: server.id, phase: 'match', done, total }));
    return { serverId: server.id, at, titles: withDebridRefs(titles, files), unmatched };
  }
  const { files, nfos } = await scanFolder(server.userId ?? '');
  onProgress?.({ serverId: server.id, phase: 'match', done: 0, total: files.length });
  const { titles, unmatched } = await indexFolder(files, nfos, server.overrides ?? {}, undefined, (done, total) => onProgress?.({ serverId: server.id, phase: 'match', done, total }));
  void folderBase();
  return { serverId: server.id, at, titles, unmatched };
}

/** Relit un serveur et enregistre son index (une seule lecture à la fois par serveur). */
export function syncServer(server: MediaServer, onProgress?: (p: SyncProgress) => void): Promise<ServerIndex> {
  const known = running.get(server.id);
  if (known) return known;
  const work = build(server, onProgress).then(async (index) => {
    await saveIndex(index);
    return index;
  }).finally(() => running.delete(server.id));
  running.set(server.id, work);
  return work;
}

/** Au démarrage : relit en arrière-plan les serveurs actifs dont l'index a plus de 12 h. Ne lève jamais. */
export async function refreshStale(now = Date.now()): Promise<void> {
  for (const server of getServers().filter((x) => x.enabled)) {
    const index = await getIndex(server.id).catch(() => null);
    if (!index || now - index.at > STALE_MS) await syncServer(server).catch(() => undefined);
  }
}
