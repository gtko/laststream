const ROOT = 'https://laststream.app';
const BASE = 'https://app.laststream.app/app/';
export const PLATFORMS = {
  '/api/android': 'android',
  '/api/windows': 'tauri/windows-x86_64',
  '/api/macos-aarch64': 'tauri/macos-aarch64',
  '/api/macos-x86_64': 'tauri/macos-x86_64',
  '/api/linux': 'tauri/linux-x86_64',
};
const FLAGS_URL = 'https://app.laststream.app/flags';
const FLAGS_TTL_MS = 60_000;
let flagsCache = null;

export async function pricesVisible(env, now = Date.now()) {
  if (flagsCache && flagsCache.until > now) return flagsCache.visible;
  let visible = flagsCache ? flagsCache.visible : false;
  try {
    const r = await env.APP.fetch(FLAGS_URL, { headers: { accept: 'application/json' } });
    if (r.ok) {
      const f = await r.json();
      visible = f !== null && typeof f === 'object' && f.tarifs === true && f.beta !== true;
    }
  } catch {
  }
  flagsCache = { visible, until: now + FLAGS_TTL_MS };
  return visible;
}

export function resetFlagsCache() {
  flagsCache = null;
}

export function showPricesIn(html) {
  return html.replace(/(<body\b[^>]*?)\s+data-tarifs="bientot"/i, '$1');
}
const PAYMENT_PAGE = /^\/(?:paiement|([a-z]{2,3}(?:-[A-Za-z]{2})?)\/payment)\/?(?:index\.html)?$/;

export function paymentRedirect(pathname) {
  const m = PAYMENT_PAGE.exec(pathname);
  if (!m) return null;
  return (m[1] ? '/' + m[1] + '/' : '/') + '#tarif';
}

const GITHUB_RELEASES = 'https://github.com/gtko/laststream/releases/download/';

export function allowedUrl(platform, url) {
  if (typeof url !== 'string' || url.includes('..')) return false;
  if (url.startsWith(BASE + platform + '/')) return true;
  return platform === 'android' && url.startsWith(GITHUB_RELEASES) && url.endsWith('.apk');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname === 'www.laststream.app') {
      return new Response(null, { status: 301, headers: { Location: ROOT + url.pathname + url.search } });
    }
    const to = paymentRedirect(url.pathname);
    if (to && !(await pricesVisible(env))) {
      return new Response(null, { status: 302, headers: { Location: to, 'cache-control': 'no-store' } });
    }
    const platform = PLATFORMS[url.pathname];
    if (platform) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method Not Allowed', { status: 405 });
      try {
        const r = await env.APP.fetch(BASE + platform + '/latest.json');
        if (!r.ok) throw new Error(String(r.status));
        const j = await r.json();
        const out = { versionName: j.versionName, size: j.size, url: j.url, sha256: j.sha256, notes: j.notes };
        if (!allowedUrl(platform, out.url)) throw new Error('url');
        return Response.json(out, { headers: { 'cache-control': 'public, max-age=300' } });
      } catch {
        return Response.json({ error: 'unavailable' }, { status: 502, headers: { 'cache-control': 'no-store' } });
      }
    }
    const res = await env.ASSETS.fetch(request);
    if (url.pathname.startsWith('/assets/fonts/') && res.ok) {
      const out = new Response(res.body, res);
      out.headers.set('Access-Control-Allow-Origin', '*');
      return out;
    }
    if (res.ok && (res.headers.get('content-type') || '').includes('text/html') && (await pricesVisible(env))) {
      const html = showPricesIn(await res.text());
      const headers = new Headers(res.headers);
      headers.delete('content-length');
      headers.delete('etag');
      headers.set('cache-control', 'public, max-age=60');
      return new Response(html, { status: res.status, headers });
    }
    return res;
  },
};
