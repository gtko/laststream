import { getIndex, getServers } from './store';
import type { IndexedTitle, MediaServer } from './types';

function isPrivateV4(a: number, b: number): boolean {
  if (a === 10 || a === 127) return true;
  if (a === 192) return b === 168;
  if (a === 172) return b >= 16 && b <= 31;
  return a === 169 && b === 254;
}

const isLocalV6 = (host: string) => host === '::1' || host.startsWith('fe80:') || /^f[cd][0-9a-f]{2}:/.test(host);

const isLocalName = (host: string) => !host.includes('.') || /\.(local|lan|home|internal|localdomain|home\.arpa)$/.test(host);

function hostOf(url: string): string {
  try { return new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, ''); } catch { return ''; }
}

export function isLocalAddress(url: string): boolean {
  const host = hostOf(url);
  if (!host) return false;
  if (host === 'localhost') return true;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (v4) return isPrivateV4(Number(v4[1]), Number(v4[2]));
  if (host.includes(':')) return isLocalV6(host);
  return isLocalName(host);
}

export function worksOffline(s: Pick<MediaServer, 'kind' | 'url' | 'uris' | 'enabled'>): boolean {
  if (!s.enabled) return false;
  if (s.kind === 'folder') return true;
  if (s.kind === 'debrid') return false;
  return [s.url, ...(s.uris ?? [])].some((u) => !!u && isLocalAddress(u));
}

export async function offlineTitles(): Promise<IndexedTitle[]> {
  const out: IndexedTitle[] = [];
  const seen = new Set<string>();
  for (const s of getServers()) {
    if (!worksOffline(s)) continue;
    const idx = await getIndex(s.id).catch(() => null);
    for (const t of idx?.titles ?? []) {
      const k = t.tmdb ? t.type + ':' + t.tmdb : 'key:' + s.id + ':' + t.key;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(t);
    }
  }
  return out;
}
