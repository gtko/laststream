import { DebridEgressBlockedError, guardedFetch, reportUnhandledError } from './egress-guard.js';

const BLOCKED_PATH = /(^|\/)lt\/tv\/hls(\/|$)/;

const WEBSOCKET_PARTY_PATH = /^\/party\/[^/]+\/ws$/;
const WEBSOCKET_REMOTE_PATH = /^\/remote\/[A-Za-z0-9_-]{22}\/ws$/;
const WEBSOCKET_EXACT_PATHS = new Set(['/user/social/live']);

const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer',
  'transfer-encoding', 'upgrade', 'proxy-connection',
]);

const json = (status, body, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });

export function normalizePath(pathname) {
  let decoded = pathname;
  for (let i = 0; i < 3; i += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      return null;
    }
  }
  const segments = [];
  for (const part of decoded.toLowerCase().replaceAll('\\', '/').split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') segments.pop();
    else segments.push(part);
  }
  return `/${segments.join('/')}`;
}

export function isBlockedPath(pathname) {
  const normalized = normalizePath(pathname);
  return normalized === null || BLOCKED_PATH.test(normalized);
}

const requestIdOf = (request) => (request.headers.get('cf-ray') ?? '').slice(0, 64) || crypto.randomUUID();

function egressFetch(target, init, { trigger, request, env, ctx }) {
  return guardedFetch(fetch, target, { init, trigger, env, ctx, requestId: requestIdOf(request) });
}

function upstreamHeaders(request, publicHost, env) {
  const headers = new Headers();
  for (const [name, value] of request.headers) {
    const lower = name.toLowerCase();
    if (HOP_BY_HOP.has(lower) || lower === 'host' || lower === 'content-length') continue;
    if (lower.startsWith('cf-') || lower.startsWith('x-forwarded-') || lower.startsWith('x-laststream-')) continue;
    if (lower === 'x-real-ip' || lower === 'forwarded') continue;
    headers.set(name, value);
  }
  if (env.EDGE_SECRET) headers.set('x-laststream-edge', env.EDGE_SECRET);
  const clientIp = request.headers.get('cf-connecting-ip');
  if (clientIp) headers.set('x-laststream-client-ip', clientIp);
  const cf = request.cf;
  if (cf && typeof cf.asn === 'number') headers.set('x-laststream-client-asn', String(cf.asn));
  if (cf && typeof cf.asOrganization === 'string') headers.set('x-laststream-client-asorg', encodeURIComponent(cf.asOrganization.slice(0, 200)));
  if (cf && typeof cf.country === 'string') headers.set('x-laststream-client-country', cf.country.slice(0, 2));
  headers.set('x-forwarded-proto', 'https');
  headers.set('x-forwarded-host', publicHost);
  return headers;
}

const TRANSIENT_STATUS = new Set([502, 503, 504, 530, 1033]);
const MAX_BUFFERED_BODY = 1024 * 1024;
const MAX_RETRIES = 2;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const retryDelay = (env) => (env.RETRY_DELAY_MS !== undefined ? Number(env.RETRY_DELAY_MS) : 200 + Math.random() * 300);

const RESTART_PAGE = `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="5"><title>Laststream redémarre</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f1115;color:#e8eaed;font:16px system-ui,sans-serif;text-align:center;padding:16px}
h1{font-size:1.4rem;margin:0 0 .5rem}p{margin:0;color:#9aa0a6}</style></head>
<body><main><h1>Laststream redémarre…</h1><p>Nouvel essai automatique dans quelques secondes.</p></main>
<script>setTimeout(function(){location.reload()},5000)</script></body></html>`;

function unavailable(request, body, retryAfter) {
  const accept = request.headers.get('accept') ?? '';
  if (accept.includes('text/html')) {
    return new Response(RESTART_PAGE, {
      status: 503,
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'retry-after': retryAfter },
    });
  }
  return json(503, body, { 'retry-after': retryAfter });
}

function passthrough(upstream) {
  const headers = new Headers();
  for (const [name, value] of upstream.headers) {
    if (!HOP_BY_HOP.has(name.toLowerCase())) headers.append(name, value);
  }
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers });
}

async function forward(send, { retries, idempotent, env }) {
  let detail = 'inconnu';
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (attempt > 0) await sleep(retryDelay(env));
    let upstream;
    try {
      upstream = await send();
    } catch (error) {
      detail = String(error?.message ?? error).slice(0, 120);
      continue;
    }
    if (!TRANSIENT_STATUS.has(upstream.status) || !idempotent || attempt === retries) return { response: upstream };
    await upstream.body?.cancel();
  }
  return { response: null, detail };
}

async function relay(request, env) {
  const url = new URL(request.url);
  if (isBlockedPath(url.pathname)) {
    return json(403, { error: 'forbidden_path', message: 'Le relais TV HLS ne passe pas par ce domaine.' });
  }

  const headers = upstreamHeaders(request, url.host, env);

  if ((request.headers.get('upgrade') || '').toLowerCase() === 'websocket') {
    const allowed = WEBSOCKET_PARTY_PATH.test(url.pathname) || WEBSOCKET_REMOTE_PATH.test(url.pathname) || WEBSOCKET_EXACT_PATHS.has(url.pathname);
    if (!allowed || env.CORE === undefined) {
      return json(426, { error: 'upgrade_required', message: 'WebSocket réservé aux salons de watch party, au direct social et à la télécommande.' });
    }
    headers.set('upgrade', 'websocket');
    return env.CORE.fetch(new Request(request.url, { method: 'GET', headers }));
  }

  const hasBody = request.body !== null && request.method !== 'GET' && request.method !== 'HEAD';
  const idempotent = !hasBody;

  let body;
  let retries = MAX_RETRIES;
  if (hasBody) {
    retries = 0;
    body = request.body;
    const length = Number(request.headers.get('content-length'));
    if (request.headers.has('content-length') && Number.isFinite(length) && length <= MAX_BUFFERED_BODY) {
      body = await request.arrayBuffer();
      retries = 1;
    }
  }

  const core =
    env.CORE === undefined
      ? { response: null, detail: 'liaison CORE absente' }
      : await forward(() => env.CORE.fetch(new Request(request.url, { method: request.method, headers, body, redirect: 'manual' })), {
          retries,
          idempotent,
          env,
        });
  if (core.response !== null) return passthrough(core.response);

  return unavailable(request, { error: 'upstream_unreachable', message: 'Le serveur est injoignable pour le moment.', detail: core.detail }, '15');
}

function appFile(pathname) {
  const name = pathname.split('/').pop();
  if (/^\/app\/android\/laststream-\d{10}\.apk$/.test(pathname)) {
    return { key: 'android/' + name, type: 'application/vnd.android.package-archive' };
  }
  if (/^\/app\/windows\/Laststream-Setup-\d+\.\d+\.\d+\.exe$/.test(pathname)) {
    return { key: 'windows/' + name, type: 'application/vnd.microsoft.portable-executable', attachment: true, name };
  }
  if (pathname === '/app/windows/latest.json') {
    return { key: 'windows/latest.json', type: 'application/json', cache: 'public, max-age=300', feed: 'json' };
  }
  if (pathname === '/app/windows/latest.json.sig') {
    return { key: 'windows/latest.json.sig', type: 'text/plain; charset=utf-8', cache: 'public, max-age=300', feed: 'sig' };
  }
  return null;
}

const ANDROID_FEED_URL = 'https://github.com/gtko/laststream/releases/latest/download/android-latest.json';
const ANDROID_APK_PREFIX = 'https://github.com/gtko/laststream/releases/download/';

function isAndroidFeed(j) {
  return !!j && Number.isInteger(j.versionCode) && j.versionCode > 0
    && typeof j.url === 'string' && j.url.startsWith(ANDROID_APK_PREFIX) && j.url.endsWith('.apk') && !j.url.includes('..')
    && typeof j.sha256 === 'string' && /^[0-9a-f]{64}$/.test(j.sha256);
}

async function androidFeed(request, env, ctx) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return json(405, { error: 'method_not_allowed' });
  try {
    const r = await egressFetch(env.ANDROID_FEED_URL || ANDROID_FEED_URL, { redirect: 'follow', cf: { cacheTtl: 300, cacheEverything: true } }, { trigger: 'android_feed', request, env, ctx });
    if (r.ok) {
      const feed = await r.json();
      if (isAndroidFeed(feed)) {
        const headers = { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' };
        return new Response(request.method === 'HEAD' ? null : JSON.stringify(feed), { status: 200, headers });
      }
    }
  } catch (error) {
    if (error instanceof DebridEgressBlockedError) throw error;
  }
  return relay(request, env);
}

const WINDOWS_FEED_URL = 'https://github.com/gtko/laststream/releases/latest/download/latest.json';
const RELEASE_DOWNLOAD = 'https://github.com/gtko/laststream/releases/download/';
const RELEASE_LATEST = 'https://github.com/gtko/laststream/releases/latest/download/';
const WINDOWS_PUBLIC = 'https://app.laststream.app/app/windows/';
const FEED_MAX_CHARS = 16384;

function windowsFeedVersion(text) {
  let j;
  try { j = JSON.parse(text); } catch { return null; }
  if (!j || typeof j.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(j.version)) return null;
  if (j.url !== `${WINDOWS_PUBLIC}Laststream-Setup-${j.version}.exe`) return null;
  return typeof j.sha256 === 'string' && /^[0-9a-f]{64}$/.test(j.sha256) ? j.version : null;
}

async function windowsFeed(request, env, ctx, sig) {
  try {
    const r = await egressFetch(env.WINDOWS_FEED_URL || WINDOWS_FEED_URL, { redirect: 'follow', cf: { cacheTtl: 300, cacheEverything: true } }, { trigger: 'windows_feed', request, env, ctx });
    if (!r.ok) return null;
    const text = await r.text();
    const version = text.length <= FEED_MAX_CHARS ? windowsFeedVersion(text) : null;
    if (version === null) return null;
    const head = request.method === 'HEAD';
    if (!sig) return new Response(head ? null : text, { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' } });
    const s = await egressFetch(`${RELEASE_DOWNLOAD}v${version}/latest.json.sig`, { redirect: 'follow', cf: { cacheTtl: 300, cacheEverything: true } }, { trigger: 'windows_feed_sig', request, env, ctx });
    if (!s.ok) return null;
    const signature = await s.text();
    if (signature.length > FEED_MAX_CHARS) return null;
    return new Response(head ? null : signature, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=300' } });
  } catch (error) {
    if (error instanceof DebridEgressBlockedError) throw error;
    return null;
  }
}

async function githubInstaller(request, env, ctx, file) {
  const version = file.version ?? /^Laststream-Setup-(\d+\.\d+\.\d+)\.exe$/.exec(file.name)?.[1];
  if (!version) return json(404, { error: 'not_found' });
  const range = request.headers.get('range');
  let r;
  try {
    r = await egressFetch(`${RELEASE_DOWNLOAD}v${version}/${file.name}`, { redirect: 'follow', headers: range ? { range } : {} }, { trigger: 'github_installer', request, env, ctx });
  } catch (error) {
    if (error instanceof DebridEgressBlockedError) throw error;
    return json(502, { error: 'upstream_unreachable' });
  }
  if (r.status !== 200 && r.status !== 206) {
    await r.body?.cancel();
    return json(404, { error: 'not_found' });
  }
  const headers = new Headers({
    'content-type': file.type,
    'content-disposition': `attachment; filename="${file.name}"`,
    'accept-ranges': 'bytes',
    'cache-control': 'public, max-age=86400, immutable',
  });
  for (const name of ['content-length', 'content-range', 'etag']) {
    const value = r.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (request.method === 'HEAD') {
    await r.body?.cancel();
    return new Response(null, { status: r.status, headers });
  }
  return new Response(r.body, { status: r.status, headers });
}

const TAURI_PLATFORMS = { 'macos-aarch64': ['app.tar.gz', 'dmg'], 'macos-x86_64': ['app.tar.gz', 'dmg'], 'windows-x86_64': ['setup.exe'], 'linux-x86_64': ['AppImage', 'deb'] };
const TAURI_UPDATE_EXT = { macos: 'app.tar.gz', windows: 'setup.exe', linux: 'AppImage' };
const TAURI_PUBLIC = 'https://app.laststream.app/app/tauri/';
const TAURI_TYPES = { 'app.tar.gz': 'application/gzip', dmg: 'application/x-apple-diskimage', 'setup.exe': 'application/vnd.microsoft.portable-executable', AppImage: 'application/vnd.appimage', deb: 'application/vnd.debian.binary-package' };

function tauriRequest(pathname) {
  const m = /^\/app\/tauri\/([a-z0-9_-]+)\/(.+)$/.exec(pathname);
  if (!m || !Object.hasOwn(TAURI_PLATFORMS, m[1])) return null;
  const [, platform, name] = m;
  if (name === 'latest.json') return { platform, feed: 'json' };
  if (name === 'latest.json.sig') return { platform, feed: 'sig' };
  const escaped = platform.replace(/[-_]/g, '\\$&');
  for (const ext of TAURI_PLATFORMS[platform]) {
    const f = new RegExp(`^Laststream-(\\d+\\.\\d+\\.\\d+)-${escaped}\\.${ext.replace(/\./g, '\\.')}$`).exec(name);
    if (f) return { platform, file: name, version: f[1], type: TAURI_TYPES[ext] };
  }
  return null;
}

export function tauriFeedVersion(text, platform) {
  let j;
  try { j = JSON.parse(text); } catch { return null; }
  if (!j || typeof j.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(j.version)) return null;
  const ext = TAURI_UPDATE_EXT[platform.split('-')[0]];
  if (j.url !== `${TAURI_PUBLIC}${platform}/Laststream-${j.version}-${platform}.${ext}`) return null;
  return typeof j.sha256 === 'string' && /^[0-9a-f]{64}$/.test(j.sha256) ? j.version : null;
}

async function tauriRoute(request, env, ctx, req) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return json(405, { error: 'method_not_allowed' });
  const head = request.method === 'HEAD';
  const cached = { redirect: 'follow', cf: { cacheTtl: 300, cacheEverything: true } };
  try {
    if (req.feed) {
      const r = await egressFetch(`${RELEASE_LATEST}tauri-${req.platform}-latest.json`, cached, { trigger: 'tauri_feed', request, env, ctx });
      if (!r.ok) return json(404, { error: 'not_found' });
      const text = await r.text();
      const version = text.length <= FEED_MAX_CHARS ? tauriFeedVersion(text, req.platform) : null;
      if (version === null) return json(404, { error: 'not_found' });
      if (req.feed === 'json') return new Response(head ? null : text, { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' } });
      const s = await egressFetch(`${RELEASE_DOWNLOAD}v${version}/tauri-${req.platform}-latest.json.sig`, cached, { trigger: 'tauri_feed_sig', request, env, ctx });
      if (!s.ok) return json(404, { error: 'not_found' });
      const signature = await s.text();
      if (signature.length > FEED_MAX_CHARS) return json(404, { error: 'not_found' });
      return new Response(head ? null : signature, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=300' } });
    }
  } catch (error) {
    if (error instanceof DebridEgressBlockedError) throw error;
    return json(502, { error: 'upstream_unreachable' });
  }
  return githubInstaller(request, env, ctx, { name: req.file, type: req.type, version: req.version });
}

const MODEL_FILES = {
  'sensitive/tinyclip40-vision-int8.onnx.gz': { tag: 'models-sensitive-v1', type: 'application/gzip' },
};

export function modelRequest(pathname) {
  const m = /^\/models\/([a-z0-9-]+\/[a-z0-9._-]+)$/.exec(pathname);
  return m && Object.hasOwn(MODEL_FILES, m[1]) ? { key: m[1], ...MODEL_FILES[m[1]] } : null;
}

export const MODEL_CACHE_TTL = { '200-299': 86400, '300-599': 0 };

const MODEL_CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, HEAD, OPTIONS', 'access-control-expose-headers': 'content-length, content-range' };

async function modelRoute(request, env, ctx, model) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...MODEL_CORS, 'access-control-allow-headers': 'range', 'access-control-max-age': '86400' } });
  if (request.method !== 'GET' && request.method !== 'HEAD') return json(405, { error: 'method_not_allowed' });
  const name = model.key.split('/')[1];
  let r;
  try {
    r = await egressFetch(`${RELEASE_DOWNLOAD}${model.tag}/${name}`, { redirect: 'follow', cf: { cacheTtlByStatus: MODEL_CACHE_TTL, cacheEverything: true } }, { trigger: 'model_download', request, env, ctx });
  } catch (error) {
    if (error instanceof DebridEgressBlockedError) throw error;
    return json(502, { error: 'upstream_unreachable' });
  }
  if (r.status !== 200) {
    await r.body?.cancel();
    return json(404, { error: 'not_found' });
  }
  const headers = new Headers({ ...MODEL_CORS, 'content-type': model.type, 'cache-control': 'public, max-age=604800, immutable' });
  const len = r.headers.get('content-length');
  if (len) headers.set('content-length', len);
  if (request.method === 'HEAD') {
    await r.body?.cancel();
    return new Response(null, { status: 200, headers });
  }
  return new Response(r.body, { status: 200, headers });
}

function internalError(error, request, env, ctx) {
  reportUnhandledError(error, env, ctx, requestIdOf(request));
  return json(500, { error: 'internal' });
}

async function route(request, env, ctx) {
  const { pathname } = new URL(request.url);
  if (pathname === '/app/android/latest.json') return androidFeed(request, env, ctx);
  const tauri = tauriRequest(pathname);
  if (tauri) return tauriRoute(request, env, ctx, tauri);
  const model = modelRequest(pathname);
  if (model) return modelRoute(request, env, ctx, model);
  const file = env.APP_FILES && appFile(pathname);
  if (file) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return json(405, { error: 'method_not_allowed' });
    if (file.feed) {
      const fresh = await windowsFeed(request, env, ctx, file.feed === 'sig');
      if (fresh) return fresh;
    }
    const obj = await env.APP_FILES.get(file.key, { range: request.headers });
    if (!obj) return file.attachment ? githubInstaller(request, env, ctx, file) : json(404, { error: 'not_found' });
    const headers = new Headers();
    obj.writeHttpMetadata(headers);
    headers.set('content-type', file.type);
    if (file.attachment) headers.set('content-disposition', `attachment; filename="${file.name}"`);
    headers.set('etag', obj.httpEtag);
    headers.set('accept-ranges', 'bytes');
    headers.set('cache-control', file.cache ?? 'public, max-age=86400, immutable');
    if (obj.range && request.headers.has('range')) {
      const r = obj.range;
      const start = 'offset' in r ? r.offset : obj.size - r.suffix;
      const len = 'length' in r && r.length !== undefined ? r.length : obj.size - start;
      headers.set('content-range', `bytes ${start}-${start + len - 1}/${obj.size}`);
      return new Response(request.method === 'HEAD' ? null : obj.body, { status: 206, headers });
    }
    headers.set('content-length', String(obj.size));
    return new Response(request.method === 'HEAD' ? null : obj.body, { status: 200, headers });
  }
  if (pathname.startsWith('/__laststream/')) return json(404, { error: 'not_found' });
  return relay(request, env);
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await route(request, env, ctx);
    } catch (error) {
      if (error instanceof DebridEgressBlockedError) return json(502, { error: error.code });
      return internalError(error, request, env, ctx);
    }
  },
};
