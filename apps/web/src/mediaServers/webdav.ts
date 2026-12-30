import { shellHttp, type HttpFn, type HttpResponse } from '../sources/debrid/http';
import { shellCall } from './shellCall';
import { VIDEO_EXT } from './parseName';
import type { ScannedFile } from './folder';
import { MediaServerError, type MediaFile, type MediaServer } from './types';
import { t } from '../i18n';

export type DavFlavor = 'webdav' | 'nextcloud' | 'pcloud';

const MAX_DIRS = 3_000;
const MAX_DEPTH = 10;
const MAX_NFO = 400;
const PROPFIND_BODY = '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/></d:prop></d:propfind>';

let override: HttpFn | null = null;
export function setDavHttp(fn: HttpFn | null): void { override = fn; }


const http = (): HttpFn => override ?? shellHttp(undefined, 'native-media-http');

export function davBase(flavor: DavFlavor, input: { url?: string; user?: string; region?: 'eu' | 'us' }): string {
  if (flavor === 'pcloud') return input.region === 'us' ? 'https://webdav.pcloud.com/' : 'https://ewebdav.pcloud.com/';
  const raw = (input.url ?? '').trim();
  if (!raw || (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) && !/^https?:\/\//i.test(raw))) return '';
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : (flavor === 'nextcloud' ? 'https://' : 'http://') + raw); } catch { return ''; }
  if (!/^https?:$/.test(u.protocol) || !u.hostname || u.username || u.password) return '';
  u.search = '';
  u.hash = '';
  if (flavor === 'nextcloud') {
    if (!/\/remote\.php\/(dav|webdav)/.test(u.pathname)) {
      const root = u.pathname.replace(/\/(index\.php.*|apps\/.*)?$/, '').replace(/\/+$/, '');
      const user = (input.user ?? '').trim();
      if (!user) return '';
      u.pathname = root + '/remote.php/dav/files/' + encodeURIComponent(user) + '/';
    }
  }
  return u.origin + u.pathname.replace(/\/*$/, '/');
}

const basicAuth = (user: string, pass: string): string => 'Basic ' + btoa(String.fromCharCode(...new TextEncoder().encode(user + ':' + pass)));

export interface DavEntry { path: string; dir: boolean; size?: number }

export function parseMultistatus(xml: string): DavEntry[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) return [];
  const out: DavEntry[] = [];
  for (const res of Array.from(doc.getElementsByTagNameNS('DAV:', 'response'))) {
    const href = res.getElementsByTagNameNS('DAV:', 'href')[0]?.textContent?.trim();
    if (!href) continue;
    let path: string;
    try { path = decodeURIComponent(new URL(href, 'http://x').pathname); } catch { continue; }
    const dir = res.getElementsByTagNameNS('DAV:', 'collection').length > 0;
    const len = Number(res.getElementsByTagNameNS('DAV:', 'getcontentlength')[0]?.textContent);
    out.push({ path, dir, ...(Number.isFinite(len) && len > 0 ? { size: len } : {}) });
  }
  return out;
}

async function request(url: string, init: { method: 'PROPFIND' | 'GET'; auth: string; depth?: string }): Promise<HttpResponse> {
  try {
    return await http()({
      url,
      method: init.method,
      timeoutMs: 60_000,
      headers: {
        ...(init.auth ? { Authorization: init.auth } : {}),
        ...(init.method === 'PROPFIND' ? { Depth: init.depth ?? '1', 'Content-Type': 'application/xml; charset=utf-8' } : {}),
      },
      ...(init.method === 'PROPFIND' ? { body: PROPFIND_BODY } : {}),
    });
  } catch {
    throw new MediaServerError('network', t('Partage injoignable depuis cet appareil. Si l’app ordinateur est ancienne, mets-la à jour.'));
  }
}

function check(res: HttpResponse): void {
  if (res.status === 401 || res.status === 403) throw new MediaServerError('denied', t('Le partage a refusé l’accès : vérifie l’identifiant et le mot de passe.'));
  if (res.status === 404) throw new MediaServerError('invalid', t('Dossier introuvable à cette adresse.'));
  if (res.status === 405 || res.status === 501) throw new MediaServerError('unsupported', t('Cette adresse ne répond pas en WebDAV.'));
  if (res.status !== 207 && (res.status < 200 || res.status >= 300)) throw new MediaServerError('other', t('Réponse inattendue du serveur (HTTP {status}).', { status: res.status }));
}

const authOf = (server: Pick<MediaServer, 'userId' | 'token'>): string => (server.userId || server.token ? basicAuth(server.userId ?? '', server.token) : '');

export async function checkDav(server: Pick<MediaServer, 'url' | 'userId' | 'token'>): Promise<void> {
  const res = await request(server.url, { method: 'PROPFIND', auth: authOf(server), depth: '0' });
  check(res);
}

export async function scanDav(server: Pick<MediaServer, 'url' | 'userId' | 'token'>, onProgress?: (done: number) => void): Promise<{ files: ScannedFile[]; nfos: Record<string, string> }> {
  const auth = authOf(server);
  const base = new URL(server.url);
  const root = decodeURIComponent(base.pathname).replace(/\/*$/, '/');
  const files: ScannedFile[] = [];
  const nfoPaths: string[] = [];
  const queue: { path: string; depth: number }[] = [{ path: root, depth: 0 }];
  const seen = new Set<string>();
  while (queue.length && seen.size < MAX_DIRS) {
    const { path, depth } = queue.shift()!;
    if (seen.has(path)) continue;
    seen.add(path);
    const url = base.origin + path.split('/').map((p) => encodeURIComponent(p)).join('/');
    const res = await request(url, { method: 'PROPFIND', auth });
    if (path === root) check(res);
    else if (res.status !== 207) continue;
    for (const e of parseMultistatus(new TextDecoder().decode(res.body))) {
      const p = e.dir ? e.path.replace(/\/*$/, '/') : e.path;
      if (!p.startsWith(root) || p === path) continue;
      const rel = p.slice(root.length).replace(/\/$/, '');
      const name = rel.split('/').pop() ?? '';
      if (!rel || name.startsWith('.') || name.startsWith('@')) continue;
      if (e.dir) { if (depth < MAX_DEPTH) queue.push({ path: p, depth: depth + 1 }); }
      else if (VIDEO_EXT.test(name)) { files.push({ p: rel, ...(e.size ? { s: e.size } : {}) }); onProgress?.(files.length); }
      else if (/\.nfo$/i.test(name) && nfoPaths.length < MAX_NFO) nfoPaths.push(rel);
    }
  }
  const nfos: Record<string, string> = {};
  for (const rel of nfoPaths) {
    const res = await request(new URL(rel.split('/').map(encodeURIComponent).join('/'), server.url).toString(), { method: 'GET', auth }).catch(() => null);
    if (res && res.status === 200 && res.body.length < 256 * 1024) nfos[rel] = new TextDecoder().decode(res.body);
  }
  return { files, nfos };
}

const registered = new Map<string, Promise<string>>();

export function davRelay(server: MediaServer, whole = false): Promise<string> {
  const key = server.id + '\n' + server.url + '\n' + (server.userId ?? '') + '\n' + server.token + '\n' + whole;
  let p = registered.get(key);
  if (!p) {
    p = shellCall('media-dav-set', { id: server.id, base: server.url, user: server.userId ?? '', pass: server.token, ...(whole ? { whole: true } : {}) }, 10_000)
      .then((r) => (r && r.ok && typeof r.base === 'string' ? r.base : ''))
      .catch(() => '');
    p.then((b) => { if (!b) registered.delete(key); });
    registered.set(key, p);
  }
  return p;
}

export function davStreamUrl(relay: string, server: MediaServer, file: MediaFile): string {
  return relay.replace(/\/+$/, '') + '/dav/' + encodeURIComponent(server.id) + '/' + file.ref.split('/').map(encodeURIComponent).join('/');
}
