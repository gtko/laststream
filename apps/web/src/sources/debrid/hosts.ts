const EXACT_HOSTS = ['api.alldebrid.com', 'api.torbox.app'];
const SUFFIXES = ['.debrid.it', '.alldebrid.com', '.torbox.app', '.real-debrid.com'];

export function debridHostAllowed(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host.length > 253 || !/^[a-z0-9.-]+$/.test(host)) return false;
  return EXACT_HOSTS.includes(host) || SUFFIXES.some((s) => host.endsWith(s) && host.length > s.length);
}

export function parseDebridUrl(raw: string): URL | null {
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null;
  return debridHostAllowed(url.hostname) ? url : null;
}
