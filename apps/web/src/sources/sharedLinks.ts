import { getSession } from '../data/session';
import { call } from '../data/userApi';
import { normalizeHash } from './debrid/types';

const GET_TIMEOUT_MS = 3_000;
const PUT_TIMEOUT_MS = 5_000;
const DELETE_TIMEOUT_MS = 5_000;
const SOURCE_KEY_RE = /^[A-Za-z0-9:._-]{8,256}$/;
const HTTP_URL_RE = /^https?:\/\//i;

export interface SharedLink {
  url: string;
  expiresAt?: string;
}

const isIndex = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;

export function sourceKeyFor(copy: { infoHash: string; fileIdx?: number }, episode: { season?: number; episode?: number } = {}): string | null {
  const hash = normalizeHash(copy.infoHash);
  const idx = copy.fileIdx;
  if (hash === null || !isIndex(idx)) return null;
  const ep = isIndex(episode.season) && isIndex(episode.episode) ? `:s${episode.season}e${episode.episode}` : '';
  const key = `${hash}:${idx}${ep}`;
  return SOURCE_KEY_RE.test(key) ? key : null;
}

const connected = (): boolean => getSession() !== null;

const profileHeaders = (): Record<string, string> => {
  const profileId = getSession()?.profileId;
  return profileId ? { 'x-profile-id': profileId } : {};
};

export async function getSharedLink(key: string): Promise<SharedLink | null> {
  if (!connected() || !SOURCE_KEY_RE.test(key)) return null;
  try {
    const r = await call<{ url?: unknown; expiresAt?: unknown }>('/debrid-links?sourceKey=' + encodeURIComponent(key), {
      headers: profileHeaders(),
      timeoutMs: GET_TIMEOUT_MS,
    });
    if (typeof r?.url !== 'string' || !HTTP_URL_RE.test(r.url)) return null;
    return { url: r.url, ...(typeof r.expiresAt === 'string' ? { expiresAt: r.expiresAt } : {}) };
  } catch {
    return null;
  }
}

export async function forgetSharedLink(key: string): Promise<void> {
  if (!connected() || !SOURCE_KEY_RE.test(key)) return;
  try {
    await call<unknown>('/debrid-links/' + encodeURIComponent(key), {
      method: 'DELETE',
      headers: profileHeaders(),
      timeoutMs: DELETE_TIMEOUT_MS,
    });
  } catch {
  }
}

export async function publishSharedLink(key: string, url: string, expiresAt?: string): Promise<void> {
  if (!connected() || !SOURCE_KEY_RE.test(key) || !HTTP_URL_RE.test(url)) return;
  try {
    await call<unknown>('/debrid-links', {
      method: 'PUT',
      body: { sourceKey: key, url, ...(expiresAt ? { expiresAt } : {}) },
      headers: profileHeaders(),
      timeoutMs: PUT_TIMEOUT_MS,
    });
  } catch {
  }
}
