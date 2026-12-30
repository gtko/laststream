import { reduceHost, scrubPath, scrubText as scrubTextWith, tryScrubUrl, type ScrubOptions } from '@laststream/protocol/scrub';
import type { Breadcrumb, ErrorEvent, Exception } from '@sentry/browser';

const EXTENSION = /^(?:chrome|moz|safari|safari-web|ms-browser|edge)-extension:\/\//i;
const NO_BREADCRUMB: ReadonlySet<string> = new Set(['ui.click', 'ui.input', 'console']);

const NOISE: readonly RegExp[] = [
  /ResizeObserver loop (?:limit exceeded|completed with undelivered notifications)/i,
  /\bAbortError\b|The user aborted a request|signal is aborted without reason|The operation was aborted/i,
  /The play\(\) request was interrupted|play\(\) failed because the user didn['’]t interact|no supported sources?|Failed to load because no supported source|fetching process for the media resource was aborted|MEDIA_ERR_SRC_NOT_SUPPORTED/i,
  /(?:chrome|moz|safari|safari-web|ms-browser|edge)-extension:\/\//i,
];

const MAX_DEPTH = 20;
const URL_REMOVED = '[url retirée]';

const currentOrigin = (): string => (typeof location === 'undefined' ? '' : location.origin);

function scrubHash(hash: string): string {
  if (!hash) return '';
  if (/^#\/reset\/.+/.test(hash)) return '#/reset/[jeton]';
  if (/^#\/friend\/.+/.test(hash)) return '#/friend/[pseudo]';
  return scrubPath(hash.replace(/\?.*$/, ''));
}

const options = (appOrigin: string): ScrubOptions => ({
  origin: appOrigin,
  resolveRelative: true,
  hash: scrubHash,
  placeholders: {
    redacted: '[retiré]',
    debridUrl: URL_REMOVED,
    magnetUrl: URL_REMOVED,
    magnetText: '[magnet retiré]',
    removedUrl: URL_REMOVED,
  },
});

export function scrubUrl(raw: string, appOrigin: string = currentOrigin()): string | null {
  return tryScrubUrl(raw, options(appOrigin));
}

export function scrubText(text: string, appOrigin: string = currentOrigin()): string {
  return scrubTextWith(text, options(appOrigin));
}

function mapStrings(value: unknown, fn: (s: string) => string, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return fn(value);
  if (value === null || typeof value !== 'object') return value;
  if (depth > MAX_DEPTH) return '[tronqué]';
  if (seen.has(value)) return value;
  seen.add(value);
  const container = value as Record<string, unknown>;
  for (const key of Object.keys(container)) {
    container[key] = mapStrings(container[key], fn, depth + 1, seen);
  }
  return value;
}

export function isNoise(event: ErrorEvent): boolean {
  const values: Exception[] = event.exception?.values ?? [];
  const texts = [event.message, ...values.flatMap((v) => [v.type, v.value])];
  if (texts.some((t) => typeof t === 'string' && NOISE.some((re) => re.test(t)))) return true;
  if (values.some((v) => v.type === 'AbortError')) return true;
  return values.some((v) => {
    const top = [...(v.stacktrace?.frames ?? [])].reverse().find((f) => f.filename);
    return typeof top?.filename === 'string' && EXTENSION.test(top.filename);
  });
}

export function scrubEvent(event: ErrorEvent, appOrigin: string = currentOrigin()): ErrorEvent | null {
  if (isNoise(event)) return null;
  mapStrings(event, (s) => scrubText(s, appOrigin));
  if (event.request) {
    delete event.request.cookies;
    delete event.request.query_string;
  }
  if (event.user) {
    if (event.user.id) event.user = { id: event.user.id };
    else delete event.user;
  }
  return event;
}

export function scrubBreadcrumb(crumb: Breadcrumb, appOrigin: string = currentOrigin()): Breadcrumb | null {
  if (NO_BREADCRUMB.has(crumb.category ?? '')) return null;
  const scrub = (s: string): string => scrubText(s, appOrigin);
  const data = crumb.data ?? {};
  if (crumb.category === 'fetch' || crumb.category === 'xhr') {
    if (typeof data.url !== 'string') return null;
    let url: URL;
    try {
      url = new URL(data.url, appOrigin);
    } catch (_) {
      return null;
    }
    crumb.data = url.origin !== appOrigin
      ? { host: reduceHost(url), status_code: data.status_code }
      : { ...data, url: scrubUrl(url.href, appOrigin) ?? URL_REMOVED };
  }
  if (crumb.category === 'navigation' && crumb.data) {
    for (const key of ['from', 'to']) {
      const value = crumb.data[key];
      if (typeof value === 'string') crumb.data[key] = scrubUrl(value, appOrigin) ?? URL_REMOVED;
    }
  }
  if (crumb.message) crumb.message = scrub(crumb.message);
  if (crumb.data) mapStrings(crumb.data, scrub);
  return crumb;
}
