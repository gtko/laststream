export const DEBRID_HOST = /(^|\.)(alldebrid\.[a-z0-9.-]+|debrid\.it)$/i;

const EVENT = 'server_side_debrid_call_blocked';
const SCHEME = /^[a-z][a-z\d+.-]*:\/\//i;
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 20;

function isReplayable(body) {
  return (
    body === undefined ||
    body === null ||
    typeof body === 'string' ||
    body instanceof ArrayBuffer ||
    ArrayBuffer.isView(body) ||
    body instanceof URLSearchParams ||
    body instanceof Blob
  );
}

export class DebridEgressBlockedError extends Error {
  constructor(host) {
    super('Appel vers un débrideur refusé côté serveur.');
    this.name = 'DebridEgressBlockedError';
    this.code = 'server_side_disabled';
    this.host = host;
  }
}

function normalizeHost(raw) {
  if (typeof raw !== 'string') return null;
  let host = raw.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  host = host.replace(/\.+$/, '');
  return host === '' ? null : host;
}

function bareHost(value) {
  const authority = value.replace(/^\/\//, '').split(/[/?#\\]/)[0];
  const afterUserinfo = authority.slice(authority.lastIndexOf('@') + 1);
  if (afterUserinfo.startsWith('[')) {
    const end = afterUserinfo.indexOf(']');
    return end === -1 ? afterUserinfo.slice(1) : afterUserinfo.slice(1, end);
  }
  return afterUserinfo.replace(/:\d*$/, '');
}

export function hostOf(value) {
  if (value instanceof URL) return normalizeHost(value.hostname);
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (SCHEME.test(text)) {
    try {
      return normalizeHost(new URL(text).hostname);
    } catch {
      return null;
    }
  }
  return normalizeHost(bareHost(text));
}

export function isDebridHost(value) {
  const host = hostOf(value);
  return host !== null && DEBRID_HOST.test(host);
}

function urlOf(target) {
  try {
    if (target instanceof URL) return target;
    if (typeof target === 'string') return new URL(target);
    if (target && typeof target.url === 'string') return new URL(target.url);
  } catch {
    return null;
  }
  return null;
}

function refuse(host, options) {
  reportBlockedDebrid({ host, trigger: options.trigger, requestId: options.requestId }, options.env, options.ctx);
  return new DebridEgressBlockedError(host);
}

export async function guardedFetch(fetchFn, target, { init, trigger, env, ctx, requestId } = {}) {
  const options = { trigger, env, ctx, requestId: requestId ?? crypto.randomUUID() };
  let currentUrl = urlOf(target);
  const host = currentUrl === null ? null : normalizeHost(currentUrl.hostname);
  if (host !== null && DEBRID_HOST.test(host)) throw refuse(host, options);

  const mode = init?.redirect ?? target?.redirect ?? 'follow';
  if (mode !== 'follow') return fetchFn(target, init);

  const fromRequest = {};
  if (target instanceof Request) {
    Object.assign(fromRequest, { method: target.method, headers: target.headers, signal: target.signal });
    if (target.cache !== 'default') Object.assign(fromRequest, { cache: target.cache });
    if (target.cf !== undefined) fromRequest.cf = target.cf;
  }

  let hopInput = target;
  let hopInit = { ...fromRequest, ...init, redirect: 'manual' };
  for (let hops = 0; ; hops += 1) {
    const response = await fetchFn(hopInput, hopInit);
    const location = REDIRECT_STATUS.has(response.status) ? (response.headers?.get?.('location') ?? null) : null;
    if (location === null) return response;

    let nextUrl;
    try {
      nextUrl = new URL(location, currentUrl ?? undefined);
    } catch {
      return response;
    }

    const nextHost = normalizeHost(nextUrl.hostname);
    if (nextHost !== null && DEBRID_HOST.test(nextHost)) {
      try {
        await response.body?.cancel();
      } catch {
      }
      throw refuse(nextHost, options);
    }
    if (hops + 1 > MAX_REDIRECTS) {
      try {
        await response.body?.cancel();
      } catch {
      }
      throw new TypeError('fetch failed: too many redirects');
    }

    const method = (hopInit.method ?? (hopInput instanceof Request ? hopInput.method : 'GET')).toUpperCase();
    const toGet = response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST');
    const consumed = hopInput instanceof Request && hopInput.body !== null && hopInit.body === undefined;
    if (!toGet && (consumed || !isReplayable(hopInit.body))) return response;

    try {
      await response.body?.cancel();
    } catch {
    }

    const headers = new Headers(hopInit.headers ?? (hopInput instanceof Request ? hopInput.headers : undefined));
    if (currentUrl !== null && nextUrl.origin !== currentUrl.origin) {
      headers.delete('authorization');
      headers.delete('proxy-authorization');
      headers.delete('cookie');
    }
    if (toGet) {
      headers.delete('content-type');
      headers.delete('content-length');
      const { body: _body, ...rest } = hopInit;
      hopInit = { ...rest, method: 'GET', headers, redirect: 'manual' };
    } else {
      hopInit = { ...hopInit, headers, redirect: 'manual' };
    }
    hopInput = nextUrl.href;
    currentUrl = nextUrl;
  }
}

export function parseSentryDsn(dsn) {
  if (typeof dsn !== 'string' || dsn.length === 0 || dsn.length > 300) return null;
  let url;
  try {
    url = new URL(dsn.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username === '' || url.password !== '' || url.search !== '' || url.hash !== '') return null;
  if (isDebridHost(url.hostname)) return null;
  const segments = url.pathname.split('/').filter((part) => part !== '');
  const projectId = segments.pop();
  if (projectId === undefined || !/^\d+$/.test(projectId)) return null;
  const prefix = segments.map((part) => `/${part}`).join('');
  return { key: url.username, endpoint: `https://${url.host}${prefix}/api/${projectId}/envelope/` };
}

function sentryEnvelope(eventId, event) {
  return [
    JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString() }),
    JSON.stringify({ type: 'event', content_type: 'application/json' }),
    JSON.stringify(event),
  ].join('\n') + '\n';
}

export function releaseOf(env) {
  const explicit = typeof env?.RELEASE === 'string' ? env.RELEASE.trim() : '';
  if (explicit !== '') return explicit.slice(0, 64);
  const versionId = typeof env?.CF_VERSION_METADATA?.id === 'string' ? env.CF_VERSION_METADATA.id.trim() : '';
  return versionId !== '' ? versionId.slice(0, 64) : 'unknown';
}

function safeText(text) {
  return String(text)
    .replace(/[a-z][a-z\d+.-]*:\/\/\S+/gi, '[url]')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [masqué]')
    .replace(/([\w-]*(?:token|key|secret|pass(?:word)?|auth|sig(?:nature)?)[\w-]*)("?\s*[=:]\s*"?)[^\s&"',;]+/gi, '$1$2[masqué]')
    .slice(0, 200);
}

async function postSentryEvent({ tags = {}, ...fields }, env) {
  const dsn = parseSentryDsn(env?.SENTRY_DSN);
  if (dsn === null) return;
  const eventId = crypto.randomUUID().replaceAll('-', '');
  const event = {
    event_id: eventId,
    timestamp: new Date().toISOString(),
    platform: 'javascript',
    level: 'error',
    environment: 'production',
    server_name: 'laststream-edge',
    release: releaseOf(env),
    ...fields,
    tags: { platform: 'edge', release: releaseOf(env), ...tags },
  };
  await fetch(dsn.endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-sentry-envelope',
      'x-sentry-auth': `Sentry sentry_version=7, sentry_key=${dsn.key}`,
    },
    body: sentryEnvelope(eventId, event),
  });
}

function sendSentryEvent({ host, trigger, requestId }, env) {
  return postSentryEvent(
    {
      message: EVENT,
      fingerprint: ['server_side_debrid_call'],
      tags: { blocked_host: String(host ?? ''), trigger: String(trigger ?? ''), request_id: String(requestId ?? '') },
    },
    env,
  );
}

const UNHANDLED_EVENT = 'unhandled_exception';

function describeError(error) {
  try {
    const isError = error instanceof Error;
    const type = isError && typeof error.name === 'string' ? error.name : 'Error';
    const raw = isError ? error.message : error;
    return { type: type.slice(0, 64), message: safeText(raw ?? '') };
  } catch {
    return { type: 'Error', message: '' };
  }
}

export function reportBlockedDebrid(info, env, ctx) {
  const { host, trigger, requestId } = info ?? {};
  try {
    console.error(JSON.stringify({ level: 'error', event: EVENT, host, trigger, requestId }));
  } catch {
  }
  const sending = sendSentryEvent({ host, trigger, requestId }, env).catch(() => {});
  try {
    ctx?.waitUntil?.(sending);
  } catch {
  }
  return sending;
}

export function reportUnhandledError(error, env, ctx, requestId) {
  const { type, message } = describeError(error);
  try {
    console.error(JSON.stringify({ level: 'error', event: UNHANDLED_EVENT, errorName: type, requestId }));
  } catch {
  }
  const sending = postSentryEvent(
    {
      exception: { values: [{ type, value: message }] },
      fingerprint: [UNHANDLED_EVENT, type],
      tags: { trigger: 'unhandled', request_id: String(requestId ?? '') },
    },
    env,
  ).catch(() => {});
  try {
    ctx?.waitUntil?.(sending);
  } catch {
  }
  return sending;
}
