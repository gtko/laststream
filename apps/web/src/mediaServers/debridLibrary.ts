import { createHttp, jsonOf, nativeKind, type HttpFn, type HttpResponse } from '../sources/debrid/http';
import { createAllDebrid } from '../sources/debrid/alldebrid';
import { createRealDebrid } from '../sources/debrid/realdebrid';
import { createTorbox } from '../sources/debrid/torbox';
import { DebridError, PROVIDER_LABEL, type ProviderId } from '../sources/debrid/types';
import { VIDEO_EXT } from './parseName';
import type { ScannedFile } from './folder';
import { MediaServerError, type IndexedTitle, type MediaFile, type MediaServer } from './types';
import { t } from '../i18n';

export type DebridLib = ProviderId;
export const DEBRID_LIBS: readonly DebridLib[] = ['realdebrid', 'alldebrid', 'torbox'];
export const debridLabel = (p: DebridLib | undefined): string => PROVIDER_LABEL[p ?? 'realdebrid'];

const debridNeedsApp = (p: DebridLib): boolean => p !== 'alldebrid';

const MAX_TORRENTS = 500;
const RD_PAGE = 100;
const RD_GAP_MS = 300;
const AD_BATCH = 50;
const LINK_TTL_MS = 3 * 3600_000;

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
const seg = (v: string): string => v.replace(/[\\/]+/g, ' ').replace(/^\.+/, '').trim();

let override: { http?: HttpFn; sleep?: (ms: number) => Promise<void> } = {};
export function setDebridLibDeps(deps: { http?: HttpFn; sleep?: (ms: number) => Promise<void> } | null): void { override = deps ?? {}; }

const httpOf = (p: DebridLib): HttpFn => override.http ?? createHttp(p === 'alldebrid' ? 'fetch-first' : 'native-first');
const sleep = (ms: number): Promise<void> => (override.sleep ?? ((x: number) => new Promise<void>((r) => setTimeout(r, x))))(ms);

export interface DebridFile extends ScannedFile { ref: string }

const API: Record<DebridLib, string> = {
  realdebrid: 'https://api.real-debrid.com/rest/1.0',
  alldebrid: 'https://api.alldebrid.com',
  torbox: 'https://api.torbox.app/v1/api',
};

function failed(code: string): MediaServerError {
  if (code === 'denied') return new MediaServerError('denied', t('Clé refusée : copie-la de nouveau depuis ton compte.'));
  if (code === 'premium') return new MediaServerError('denied', t('Ce compte n’est pas premium : sa bibliothèque n’est pas lisible.'));
  if (code === 'unsupported') return new MediaServerError('unsupported', t('Ce débrideur ne répond qu’aux apps Laststream (ordinateur et Android), pas à un navigateur.'));
  return new MediaServerError('network', t('Débrideur injoignable pour l’instant. Réessaie dans un moment.'));
}

async function call(p: DebridLib, key: string, method: 'GET' | 'POST', path: string, form?: URLSearchParams): Promise<unknown> {
  let res: HttpResponse;
  const url = API[p] + path + (p === 'alldebrid' ? (path.includes('?') ? '&' : '?') + 'agent=laststream' : '');
  try {
    res = await httpOf(p)({
      url,
      method,
      timeoutMs: 30_000,
      headers: { Authorization: 'Bearer ' + key, Accept: 'application/json', ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      ...(form ? { body: form.toString() } : {}),
    });
  } catch (err) {
    throw failed(err instanceof DebridError && err.kind === 'unsupported' ? 'unsupported' : 'network');
  }
  const body = jsonOf(res);
  if (res.status === 401 || res.status === 403) throw failed('denied');
  if (p === 'alldebrid') {
    if (isRec(body) && body.status === 'error') {
      const code = isRec(body.error) ? str(body.error.code) : '';
      throw failed(/AUTH_/.test(code) ? 'denied' : /PREMIUM/.test(code) ? 'premium' : 'network');
    }
    if (!isRec(body) || !isRec(body.data)) throw failed('network');
    return body.data;
  }
  if (res.status === 204) return {};
  if (res.status < 200 || res.status >= 300) throw failed(isRec(body) && /bad_token/.test(str(body.error)) ? 'denied' : 'network');
  if (p === 'torbox') {
    if (!isRec(body) || body.success === false) throw failed('network');
    return body.data;
  }
  return body;
}

export async function checkDebridKey(p: DebridLib, key: string): Promise<void> {
  if (debridNeedsApp(p) && !override.http && nativeKind() === null) throw failed('unsupported');
  const http = httpOf(p);
  const provider = p === 'alldebrid' ? createAllDebrid({ apiKey: key, http }) : p === 'torbox' ? createTorbox({ apiKey: key, http }) : createRealDebrid({ apiKey: key, http });
  const st = await provider.status();
  if (st.state === 'ok') return;
  throw failed(st.state === 'invalid_key' || st.state === 'suspended' ? 'denied' : st.state === 'not_premium' ? 'premium' : st.state === 'unsupported' ? 'unsupported' : 'network');
}

function pathOf(torrent: string, file: string, single: boolean): string {
  const parts = file.split(/[\\/]+/).map(seg).filter(Boolean);
  const name = seg(torrent);
  if (single || !name || parts[0] === name) return parts.join('/');
  return [name, ...parts].join('/');
}

async function scanRealDebrid(key: string, onProgress?: (n: number) => void): Promise<DebridFile[]> {
  const ids: { id: string; name: string }[] = [];
  for (let page = 1; ids.length < MAX_TORRENTS; page += 1) {
    const list = await call('realdebrid', key, 'GET', '/torrents?page=' + page + '&limit=' + RD_PAGE);
    const rows = Array.isArray(list) ? list.filter(isRec) : [];
    for (const r of rows) if (r.status === 'downloaded' && str(r.id)) ids.push({ id: str(r.id), name: str(r.filename) });
    if (rows.length < RD_PAGE) break;
    await sleep(RD_GAP_MS);
  }
  const out: DebridFile[] = [];
  for (const { id, name } of ids.slice(0, MAX_TORRENTS)) {
    await sleep(RD_GAP_MS);
    const info = await call('realdebrid', key, 'GET', '/torrents/info/' + encodeURIComponent(id)).catch((e) => { if (e instanceof MediaServerError && e.code === 'denied') throw e; return null; });
    if (!isRec(info)) continue;
    const links = Array.isArray(info.links) ? info.links.map(str) : [];
    const chosen = (Array.isArray(info.files) ? info.files.filter(isRec) : []).filter((f) => f.selected === 1);
    if (links.length !== chosen.length) continue;
    chosen.forEach((f, i) => {
      const p = pathOf(str(info.filename) || name, str(f.path), chosen.length === 1);
      const ref = links[i] ?? '';
      if (VIDEO_EXT.test(p) && ref.startsWith('https://')) out.push({ p, ref, ...(num(f.bytes) ? { s: num(f.bytes) } : {}) });
    });
    onProgress?.(out.length);
  }
  return out;
}

async function scanTorbox(key: string): Promise<DebridFile[]> {
  const data = await call('torbox', key, 'GET', '/torrents/mylist?bypass_cache=true&limit=' + MAX_TORRENTS);
  const out: DebridFile[] = [];
  for (const tr of (Array.isArray(data) ? data.filter(isRec) : []).slice(0, MAX_TORRENTS)) {
    if (tr.download_finished !== true && tr.download_present !== true) continue;
    const files = Array.isArray(tr.files) ? tr.files.filter(isRec) : [];
    for (const f of files) {
      const p = pathOf(str(tr.name), str(f.name) || str(f.short_name), files.length === 1);
      if (VIDEO_EXT.test(p) && str(tr.id) && str(f.id)) out.push({ p, ref: str(tr.id) + ':' + str(f.id), ...(num(f.size) ? { s: num(f.size) } : {}) });
    }
  }
  return out;
}

function walkAd(nodes: unknown[], dir: string, out: { path: string; link: string; size: number }[]): void {
  for (const n of nodes) {
    if (!isRec(n)) continue;
    const name = seg(str(n.n));
    if (Array.isArray(n.e)) walkAd(n.e, dir ? dir + '/' + name : name, out);
    else if (name && str(n.l)) out.push({ path: dir ? dir + '/' + name : name, link: str(n.l), size: num(n.s) });
  }
}

async function scanAllDebrid(key: string): Promise<DebridFile[]> {
  const data = await call('alldebrid', key, 'POST', '/v4.1/magnet/status', new URLSearchParams({ status: 'ready' })) as Rec;
  const magnets = (Array.isArray(data.magnets) ? data.magnets.filter(isRec) : []).filter((m) => m.statusCode === 4 && str(m.id)).slice(0, MAX_TORRENTS);
  const names = new Map(magnets.map((m) => [str(m.id), str(m.filename)]));
  const out: DebridFile[] = [];
  for (let i = 0; i < magnets.length; i += AD_BATCH) {
    const batch = magnets.slice(i, i + AD_BATCH).map((m): [string, string] => ['id[]', str(m.id)]);
    const files = await call('alldebrid', key, 'POST', '/v4/magnet/files', new URLSearchParams(batch)) as Rec;
    for (const m of Array.isArray(files.magnets) ? files.magnets.filter(isRec) : []) {
      if (!Array.isArray(m.files)) continue;
      const flat: { path: string; link: string; size: number }[] = [];
      walkAd(m.files, '', flat);
      for (const f of flat) {
        const p = pathOf(names.get(str(m.id)) ?? '', f.path, flat.length === 1);
        if (VIDEO_EXT.test(p)) out.push({ p, ref: f.link, ...(f.size ? { s: f.size } : {}) });
      }
    }
  }
  return out;
}

export async function scanDebrid(server: Pick<MediaServer, 'debrid' | 'token'>, onProgress?: (done: number) => void): Promise<DebridFile[]> {
  const p = server.debrid ?? 'realdebrid';
  const files = p === 'torbox' ? await scanTorbox(server.token) : p === 'alldebrid' ? await scanAllDebrid(server.token) : await scanRealDebrid(server.token, onProgress);
  const seen = new Set<string>();
  const out = files.filter((f) => !seen.has(f.p) && seen.add(f.p));
  onProgress?.(out.length);
  return out;
}

export function withDebridRefs(titles: IndexedTitle[], files: readonly DebridFile[]): IndexedTitle[] {
  const refOf = new Map(files.map((f) => [f.p, f.ref]));
  const fix = (list: MediaFile[]): MediaFile[] => list.flatMap((m) => (refOf.has(m.ref) ? [{ ...m, ref: refOf.get(m.ref)! }] : []));
  return titles.map((ti) => ({
    ...ti,
    ...(ti.files ? { files: fix(ti.files) } : {}),
    ...(ti.episodes ? { episodes: Object.fromEntries(Object.entries(ti.episodes).map(([k, v]) => [k, fix(v)])) } : {}),
  }));
}

async function unlock(p: DebridLib, key: string, ref: string): Promise<string> {
  if (p === 'torbox') {
    const [tid = '', fid = ''] = ref.split(':');
    const url = await call('torbox', key, 'GET', '/torrents/requestdl?token=' + encodeURIComponent(key) + '&torrent_id=' + encodeURIComponent(tid) + '&file_id=' + encodeURIComponent(fid) + '&zip_link=false');
    return typeof url === 'string' ? url : '';
  }
  if (p === 'alldebrid') {
    const data = await call('alldebrid', key, 'POST', '/v4/link/unlock', new URLSearchParams({ link: ref })) as Rec;
    return data.delayed ? '' : str(data.link);
  }
  const data = await call('realdebrid', key, 'POST', '/unrestrict/link', new URLSearchParams({ link: ref }));
  return isRec(data) ? str(data.download) : '';
}

const links = new Map<string, { at: number; work: Promise<string> }>();

export function debridLink(server: MediaServer, file: MediaFile, now = Date.now()): Promise<string> {
  const key = server.id + '\n' + file.ref;
  const hit = links.get(key);
  if (hit && now - hit.at < LINK_TTL_MS) return hit.work;
  const work = unlock(server.debrid ?? 'realdebrid', server.token, file.ref)
    .then((u) => (/^https:\/\//i.test(u) ? u : ''))
    .catch(() => '');
  work.then((u) => { if (!u) links.delete(key); });
  links.set(key, { at: now, work });
  return work;
}

export function clearDebridLinks(): void { links.clear(); }
