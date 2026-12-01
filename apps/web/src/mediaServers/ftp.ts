/* Partages FTP d'un NAS ou d'une box (LAST-1677), app ordinateur seulement :
 *  - l'app garde le partage en mémoire (`media-ftp-set`), le liste (`media-ftp-scan`) et relaie la lecture
 *    (`/<jeton>/ftp/<id>/<chemin>`) : le mot de passe n'apparaît dans aucune adresse ;
 *  - fiches : mêmes règles que les dossiers (nom du fichier, .nfo, recherche TMDB) via `indexFolder`.
 * FTP sans chiffrement : à réserver au réseau local (le formulaire le dit). */
import { shellCall } from './shellCall';
import { VIDEO_EXT } from './parseName';
import type { ScannedFile } from './folder';
import { MediaServerError, type MediaFile, type MediaServer } from './types';
import { t } from '../i18n';

export interface FtpTarget { host: string; port: number; path: string }

/** Adresse saisie (`nas.local`, `192.168.1.10:2121/video`, `ftp://nas/video`) → hôte, port et dossier ; null si invalide. */
export function ftpTarget(raw: string): FtpTarget | null {
  const v = raw.trim();
  if (!v || (/^[a-z][a-z0-9+.-]*:\/\//i.test(v) && !/^ftp:\/\//i.test(v))) return null;
  let u: URL;
  try { u = new URL(/^ftp:\/\//i.test(v) ? v : 'ftp://' + v); } catch { return null; }
  if (!u.hostname || u.username || u.password) return null;
  const path = decodeURIComponent(u.pathname || '/');
  if (path.split('/').includes('..')) return null;
  return { host: u.hostname.replace(/^\[|\]$/g, ''), port: u.port ? Number(u.port) : 21, path: path.replace(/\/*$/, '/') };
}

/** Adresse rangée dans le serveur (`ftp://hôte:port/dossier/`), sans identifiant. */
export const ftpUrl = (x: FtpTarget): string => 'ftp://' + (x.host.includes(':') ? '[' + x.host + ']' : x.host) + ':' + x.port + x.path.split('/').map(encodeURIComponent).join('/');

type FtpServer = Pick<MediaServer, 'id' | 'url' | 'userId' | 'token'>;

const registered = new Map<string, Promise<string>>();

/** Confie le partage à l'app (en mémoire) ; rend l'adresse du serveur local, vide en cas d'échec. */
export function ftpRelay(server: FtpServer): Promise<string> {
  const key = server.id + '\n' + server.url + '\n' + (server.userId ?? '') + '\n' + server.token;
  let p = registered.get(key);
  if (!p) {
    const x = ftpTarget(server.url);
    p = (x ? shellCall('media-ftp-set', { id: server.id, host: x.host, port: x.port, path: x.path, user: server.userId ?? '', pass: server.token }, 10_000) : Promise.resolve(null))
      .then((r) => (r && r.ok && typeof r.base === 'string' ? r.base : ''))
      .catch(() => '');
    p.then((b) => { if (!b) registered.delete(key); });
    registered.set(key, p);
  }
  return p;
}

/** Toutes les vidéos du partage (chemins relatifs) et le contenu de leurs .nfo. Lève `MediaServerError` sinon. */
export async function scanFtp(server: FtpServer): Promise<{ files: ScannedFile[]; nfos: Record<string, string> }> {
  if (!(await ftpRelay(server))) throw new MediaServerError('network', t('L’app ordinateur ne répond pas : mets-la à jour puis réessaie.'));
  const r = await shellCall('media-ftp-scan', { id: server.id }, 10 * 60_000);
  if (!r) throw new MediaServerError('network', t('L’app ordinateur ne répond pas : mets-la à jour puis réessaie.'));
  if (!r.ok || !Array.isArray(r.files)) {
    if (r.code === 'denied') throw new MediaServerError('denied', t('Le partage a refusé l’accès : vérifie l’identifiant et le mot de passe.'));
    if (r.code === 'not_found') throw new MediaServerError('invalid', t('Dossier introuvable à cette adresse.'));
    throw new MediaServerError('network', t('Partage injoignable depuis cet appareil.'));
  }
  const nfos = r.nfos && typeof r.nfos === 'object' ? (r.nfos as Record<string, string>) : {};
  return { files: (r.files as ScannedFile[]).filter((f) => f && typeof f.p === 'string' && VIDEO_EXT.test(f.p)), nfos };
}

export function ftpStreamUrl(relay: string, server: MediaServer, file: MediaFile): string {
  return relay.replace(/\/+$/, '') + '/ftp/' + encodeURIComponent(server.id) + '/' + file.ref.split('/').map(encodeURIComponent).join('/');
}
