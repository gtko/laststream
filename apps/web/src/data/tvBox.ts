import { connectShell, isShellEnvironment } from '../player/shell';
import { browserFetchHttp, capacitorHttp, capacitorNative, shellHttp, type HttpFn } from '../sources/debrid/http';
import { isLanHost } from './lan';
import { nationalEntry, normText } from './tvRank';
import { t as tx, intlLocale } from '../i18n';

export const FREEBOX_PLAYLIST_URL = 'http://mafreebox.freebox.fr/freeboxtv/playlist.m3u';
const BOX_COMMAND = 'native-box-playlist';
const MAX_PLAYLIST_BYTES = 20 * 1024 * 1024;
const REFRESH_EVERY_MS = 24 * 3600 * 1000;

export type QualityKey = 'hd' | 'auto' | 'standard' | 'low';
export const QUALITY_LABELS: Record<QualityKey, string> = { hd: 'HD', auto: tx('Auto'), standard: tx('Standard'), low: tx('Bas débit') };
export const QUALITY_KEYS = Object.keys(QUALITY_LABELS) as QualityKey[];
const FALLBACK: QualityKey[] = ['hd', 'auto', 'standard', 'low'];

export interface BoxQuality { key: QualityKey; url: string }

export interface BoxChannel {
  id: string;
  list: string;
  name: string;
  num: number;
  logo: string;
  group: string;
  tvgId: string;
  local: boolean;
  qualities: BoxQuality[];
}

const STREAM_URL = /^(rtsp|rtp|udp|http|https):\/\//i;

function qualityOf(label: string, url: string): QualityKey {
  const l = normText(label);
  if (l === 'hd' || l === 'uhd' || l === '4k' || l === 'fhd') return 'hd';
  if (l === 'standard' || l === 'sd') return 'standard';
  if (l === 'basdebit' || l === 'ld' || l === 'low') return 'low';
  if (l === 'auto') return 'auto';
  const flavour = /[?&]flavour=([a-z]+)/i.exec(url)?.[1]?.toLowerCase();
  if (flavour === 'hd') return 'hd';
  if (flavour === 'sd') return 'standard';
  if (flavour === 'ld') return 'low';
  return 'auto';
}

function attrsOf(head: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of head.matchAll(/([A-Za-z0-9_-]+)="([^"]*)"/g)) out[(m[1] ?? '').toLowerCase()] = m[2] ?? '';
  return out;
}

function splitExtinf(line: string): { head: string; title: string } {
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') quoted = !quoted;
    else if (ch === ',' && !quoted) return { head: line.slice(0, i), title: line.slice(i + 1).trim() };
  }
  return { head: line, title: '' };
}

const QUALITY_SUFFIX = /\s*\(\s*(auto|hd|uhd|4k|fhd|standard|sd|ld|bas d[ée]bit)\s*\)\s*$/i;

export function parseTitle(raw: string): { num: number; name: string; label: string } {
  let title = raw.replace(/\s+/g, ' ').trim();
  let label = '';
  const q = QUALITY_SUFFIX.exec(title);
  if (q) { label = q[1] ?? ''; title = title.slice(0, q.index).trim(); }
  let num = 0;
  const n = /^(\d{1,4})\s*[-–.:]\s*(.+)$/.exec(title);
  if (n) { num = Number(n[1]); title = (n[2] ?? '').trim(); }
  const name = title.replace(/\s+(HD|UHD|4K)$/i, '').trim();
  return { num, name, label };
}

function isLocalStream(url: string): boolean {
  try { return isLanHost(new URL(url).hostname); } catch { return false; }
}

export interface ParseOptions {
  list?: string;
  freebox?: boolean;
}

export function parseM3u(text: string, opts: ParseOptions = {}): BoxChannel[] {
  const list = opts.list ?? 'box';
  const groups = new Map<string, BoxChannel>();
  let pending: { num: number; name: string; label: string; logo: string; group: string; tvgId: string } | null = null;
  for (const rawLine of String(text).replace(/^﻿/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      const { head, title } = splitExtinf(line);
      const a = attrsOf(head);
      const t = parseTitle(title || a['tvg-name'] || '');
      const chno = Number(a['tvg-chno']);
      pending = t.name ? {
        name: t.name, label: t.label, num: t.num || (Number.isInteger(chno) && chno > 0 && chno < 10000 ? chno : 0),
        logo: /^https?:\/\//i.test(a['tvg-logo'] ?? '') ? (a['tvg-logo'] ?? '') : '', group: (a['group-title'] ?? '').trim(), tvgId: (a['tvg-id'] ?? '').trim(),
      } : null;
      continue;
    }
    if (line.startsWith('#')) continue;
    if (!pending || !STREAM_URL.test(line)) { pending = null; continue; }
    const key = `${pending.num}|${normText(pending.name)}`;
    let ch = groups.get(key);
    if (!ch) {
      ch = {
        id: `${list}:${pending.num || 'x'}-${normText(pending.name)}`, list, name: pending.name, num: pending.num, logo: pending.logo, group: pending.group,
        tvgId: pending.tvgId, local: !!opts.freebox || isLocalStream(line), qualities: [],
      };
      groups.set(key, ch);
    }
    const qk = qualityOf(pending.label, line);
    if (!ch.logo && pending.logo) ch.logo = pending.logo;
    if (!ch.tvgId && pending.tvgId) ch.tvgId = pending.tvgId;
    if (!ch.group && pending.group) ch.group = pending.group;
    if (!ch.qualities.some((x) => x.key === qk)) ch.qualities.push({ key: qk, url: line });
    pending = null;
  }
  const all = Array.from(groups.values());
  const order = new Map(all.map((c, i) => [c, i]));
  return all.sort((a, b) => (a.num || 1e9) - (b.num || 1e9) || (order.get(a) ?? 0) - (order.get(b) ?? 0));
}

export function pickQuality(ch: Pick<BoxChannel, 'qualities'>, pref: QualityKey = 'hd'): BoxQuality | null {
  const order = [pref, ...FALLBACK.filter((k) => k !== pref)];
  for (const k of order) {
    const hit = ch.qualities.find((q) => q.key === k);
    if (hit) return hit;
  }
  return ch.qualities[0] ?? null;
}

type BoxKind = 'freebox' | 'url' | 'file';

export interface BoxList {
  id: string;
  name: string;
  kind: BoxKind;
  url: string;
  guideUrl: string;
  enabled: boolean;
  at: number;
  channels: BoxChannel[];
  synced?: boolean;
}

export const FREEBOX_LIST_ID = 'box';

export interface BoxListWire { id: string; name: string; kind: 'url' | 'freebox'; url: string; guideUrl: string; enabled: boolean }

export function toWire(lists: readonly BoxList[]): BoxListWire[] {
  return lists.filter((l) => l.synced && l.kind !== 'file' && l.url)
    .map((l) => ({ id: l.id, name: l.name, kind: l.kind === 'freebox' ? 'freebox' : 'url', url: l.url, guideUrl: l.guideUrl, enabled: l.enabled }));
}

export function mergeRemote(local: readonly BoxList[], remote: readonly BoxListWire[]): BoxList[] {
  const byId = new Map(local.map((l) => [l.id, l]));
  const synced: BoxList[] = remote.filter((r) => r && typeof r.id === 'string' && typeof r.url === 'string').map((r) => {
    const old = byId.get(r.id);
    const same = old && old.url === r.url;
    return {
      id: r.id, name: String(r.name || tx('Playlist')), kind: r.kind === 'freebox' ? 'freebox' : 'url', url: r.url, guideUrl: String(r.guideUrl || ''),
      enabled: r.enabled !== false, at: same ? old.at : 0, channels: same ? old.channels : [], synced: true,
    };
  });
  const ids = new Set(synced.map((l) => l.id));
  return synced.concat(local.filter((l) => !l.synced && !ids.has(l.id)));
}

export function maskUrl(raw: string): string {
  let u: URL;
  try { u = new URL(raw); } catch { return '…'; }
  const segs = u.pathname.split('/').filter(Boolean);
  const last = segs.length ? segs[segs.length - 1] : '';
  const path = segs.length > 1 ? `/…/${last}` : last ? `/${last}` : '';
  const keys = Array.from(new Set(Array.from(u.searchParams.keys())));
  return `${u.protocol}//${u.host}${path}${keys.length ? `?${keys.map((k) => `${k}=***`).join('&')}` : ''}`;
}

export function refreshDue(l: Pick<BoxList, 'enabled' | 'kind' | 'url' | 'at'>, now = Date.now()): boolean {
  return l.enabled && l.kind !== 'file' && !!l.url && now - l.at >= REFRESH_EVERY_MS;
}

export function activeChannels(lists: readonly BoxList[]): BoxChannel[] {
  const seen = new Set<string>();
  const out: BoxChannel[] = [];
  lists.forEach((l) => { if (l.enabled) l.channels.forEach((c) => { if (!seen.has(c.id)) { seen.add(c.id); out.push(c); } }); });
  return out;
}

export const newListId = (): string => `pl${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

const BOX_KEY = 'laststream.tvBoxes';
const BOX_QUALITY_KEY = 'laststream.tvBoxQuality';

export function loadLists(): BoxList[] {
  try {
    const raw = localStorage.getItem(BOX_KEY);
    const v = raw ? JSON.parse(raw) : null;
    return Array.isArray(v) ? v.filter((l) => l && typeof l.id === 'string' && Array.isArray(l.channels)) as BoxList[] : [];
  } catch { return []; }
}
export function saveLists(lists: readonly BoxList[]): void {
  try {
    if (!lists.length) localStorage.removeItem(BOX_KEY);
    else localStorage.setItem(BOX_KEY, JSON.stringify(lists));
  } catch {}
}
export function getBoxQuality(): QualityKey {
  try {
    const v = localStorage.getItem(BOX_QUALITY_KEY) as QualityKey | null;
    return v && QUALITY_KEYS.includes(v) ? v : 'hd';
  } catch { return 'hd'; }
}
export function setBoxQuality(q: QualityKey): void {
  try { localStorage.setItem(BOX_QUALITY_KEY, q); } catch {}
}

interface Named { name?: string; epgId?: string; id?: string }

function matchKey(c: Named): string {
  const e = nationalEntry(c, 'FR');
  if (e) return `n${e.num}`;
  const k = normText(c.name);
  return k ? `k${k}` : '';
}

export interface BoxRef {
  id: string;
  list: string;
  num: number;
  name: string;
  local: boolean;
  qualities: BoxQuality[];
  url: string;
  quality: QualityKey;
}

const refOf = (b: BoxChannel, quality: QualityKey): BoxRef | null => {
  const q = pickQuality(b, quality);
  return q ? { id: b.id, list: b.list, num: b.num, name: b.name, local: b.local, qualities: b.qualities, url: q.url, quality: q.key } : null;
};

export interface MergeableChannel { id: string; name: string; epgId?: string; box?: BoxRef | null; [k: string]: unknown }

export function mergeBox(catalog: MergeableChannel[], box: readonly BoxChannel[], quality: QualityKey = 'hd'): Set<string> {
  const byKey = new Map<string, BoxChannel>();
  box.forEach((b) => { const k = matchKey(b); if (k && !byKey.has(k)) byKey.set(k, b); });
  const matched = new Set<string>();
  catalog.forEach((c) => {
    const b = byKey.get(matchKey(c));
    if (!b) return;
    const ref = refOf(b, quality);
    if (!ref) return;
    c.box = ref;
    matched.add(b.id);
  });
  return matched;
}

export const boxCat = (group: string): string => (group ? `Box · ${group}` : 'Ma box');

export function boxOnlyChannels(box: readonly BoxChannel[], matched: ReadonlySet<string>, quality: QualityKey = 'hd'): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  box.forEach((b) => {
    if (matched.has(b.id)) return;
    const ref = refOf(b, quality);
    if (!ref) return;
    const e = nationalEntry(b, 'FR');
    out.push({
      id: b.id, name: b.name, logo: b.logo, group: b.group || 'Ma box', cat: boxCat(b.group), source: 'box', fast: false, url: ref.url, sig: null,
      epgId: e ? `fr:${e.epg}` : '', tvgId: b.tvgId, flaky: false, lowRel: false, alternatives: [], num: b.num || null, box: ref, boxOnly: true,
    });
  });
  return out;
}

export function boxGroups(box: readonly BoxChannel[]): string[] {
  return Array.from(new Set(box.map((b) => b.group).filter(Boolean))).sort((a, b) => a.localeCompare(b, intlLocale())).slice(0, 40);
}

export type BoxReach = boolean | null;

export interface BoxAccess { ok: boolean; note: string }

export const NOTE_WEB = tx('Disponible dans l’app sur le réseau de ta box');
export const NOTE_WEB_STREAM = tx('Disponible dans l’app : ce flux n’est pas lisible dans un navigateur');
export const NOTE_AWAY = tx('Disponible à la maison');

export function boxAccess(app: boolean, reach: BoxReach, ref: Pick<BoxRef, 'url' | 'local'>): BoxAccess {
  if (!app) {
    if (/^https:\/\//i.test(ref.url) && !ref.local) return { ok: true, note: '' };
    return { ok: false, note: ref.local ? NOTE_WEB : NOTE_WEB_STREAM };
  }
  if (reach === false && ref.local) return { ok: false, note: NOTE_AWAY };
  return { ok: true, note: '' };
}

export type BoxErrorCode = 'web_unavailable' | 'unreachable' | 'not_m3u' | 'too_large' | 'empty' | 'invalid_url';

export class BoxError extends Error {
  constructor(readonly code: BoxErrorCode) { super(code); this.name = 'BoxError'; }
}

export const BOX_MESSAGES: Record<BoxErrorCode, string> = {
  web_unavailable: tx('Disponible dans les apps Windows et Android : un navigateur ne peut pas joindre ta box.'),
  unreachable: tx('Adresse injoignable : vérifie la connexion (et le réseau de ta box pour une Freebox).'),
  not_m3u: tx('Cette adresse ne renvoie pas une playlist M3U.'),
  too_large: tx('Fichier trop volumineux (20 Mo maximum).'),
  empty: tx('Aucune chaîne trouvée dans cette playlist.'),
  invalid_url: tx('Adresse invalide : saisis une URL http(s).'),
};

export interface BoxTransport {
  native: HttpFn | null;
  fetchHttp: HttpFn;
}

function defaultTransport(): BoxTransport {
  const native = isShellEnvironment() ? shellHttp(() => connectShell(), BOX_COMMAND) : capacitorNative() ? capacitorHttp() : null;
  return { native, fetchHttp: browserFetchHttp() };
}

export const isHttpUrl = (raw: string): boolean => {
  try { const u = new URL(raw); return (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password; } catch { return false; }
};

const M3U_HEAD = /^\s*#EXTM3U/;
const headText = (b: Uint8Array): string => new TextDecoder().decode(b.subarray(0, 64)).replace(/^﻿/, '');

export async function fetchBytes(url: string, tr: BoxTransport = defaultTransport()): Promise<Uint8Array> {
  if (!isHttpUrl(url)) throw new BoxError('invalid_url');
  const hop = tr.native ?? tr.fetchHttp;
  let res;
  try {
    res = await hop({ url, method: 'GET', headers: { Accept: 'audio/x-mpegurl, text/plain, application/xml, */*' }, timeoutMs: 20_000 });
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === 'not_playlist' || code === 'not_m3u') throw new BoxError('not_m3u');
    if (code === 'too_large') throw new BoxError('too_large');
    throw new BoxError(tr.native ? 'unreachable' : 'web_unavailable');
  }
  if (res.status < 200 || res.status >= 300) throw new BoxError(tr.native ? 'unreachable' : 'web_unavailable');
  if (res.body.byteLength > MAX_PLAYLIST_BYTES) throw new BoxError('too_large');
  return res.body;
}

export function channelsFromText(text: string, opts: ParseOptions = {}): BoxChannel[] {
  if (text.length > MAX_PLAYLIST_BYTES) throw new BoxError('too_large');
  if (!M3U_HEAD.test(text.replace(/^﻿/, ''))) throw new BoxError('not_m3u');
  const list = parseM3u(text, opts);
  if (!list.length) throw new BoxError('empty');
  return list;
}

export async function fetchBoxChannels(url: string, opts: ParseOptions = {}, tr?: BoxTransport): Promise<BoxChannel[]> {
  const bytes = await fetchBytes(url, tr);
  if (!M3U_HEAD.test(headText(bytes))) throw new BoxError('not_m3u');
  return channelsFromText(new TextDecoder().decode(bytes), opts);
}

const reach = new Map<string, BoxReach>();
export const getBoxReach = (listId: string): BoxReach => reach.get(listId) ?? null;
export const setBoxReach = (listId: string, v: BoxReach): void => { reach.set(listId, v); };

export async function refreshList(l: BoxList, tr?: BoxTransport): Promise<BoxList> {
  if (l.kind === 'file' || !l.url) { setBoxReach(l.id, true); return l; }
  try {
    const channels = await fetchBoxChannels(l.url, { list: l.id, freebox: l.kind === 'freebox' }, tr);
    setBoxReach(l.id, true);
    return { ...l, channels, at: Date.now() };
  } catch (err) {
    const content = err instanceof BoxError && (err.code === 'not_m3u' || err.code === 'empty' || err.code === 'too_large');
    setBoxReach(l.id, content);
    return l;
  }
}
