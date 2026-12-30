export const MAX_SEGMENT = 40;
export const CONFIG_PLACEHOLDER = '[config]';

export const HOST_ALLOWLIST: ReadonlySet<string> = new Set([
  'api.themoviedb.org',
  'image.tmdb.org',
  'api4.thetvdb.com',
  'api.mdblist.com',
  'v3-cinemeta.strem.io',
]);
export const PROJECT_WORKERS_DEV = /\.gtux-prog\.workers\.dev$/;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;

export const isConfigSegment = (segment: string): boolean => segment.length > MAX_SEGMENT;

export function scrubPath(path: string): string {
  return path
    .split('/')
    .map((segment) => (isConfigSegment(segment) ? CONFIG_PLACEHOLDER : segment))
    .join('/');
}

export const isIpLiteral = (host: string): boolean => IPV4.test(host) || host.startsWith('[');
export const isLocalName = (host: string): boolean => host === 'localhost' || host.endsWith('.local');

export function reduceHost(url: { hostname: string; protocol: string; host: string }): string {
  const host = url.hostname.toLowerCase();
  if (isIpLiteral(host)) return '[ip]';
  if (!host || isLocalName(host)) return '[host]';
  if (HOST_ALLOWLIST.has(host) || PROJECT_WORKERS_DEV.test(host)) return `${url.protocol}//${url.host}`;
  return '[host]';
}

export interface ScrubPlaceholders {
  redacted: string;
  config: string;
  debridUrl: string;
  magnetUrl: string;
  magnetText: string;
  removedUrl: string;
}

export const DEFAULT_PLACEHOLDERS: Readonly<ScrubPlaceholders> = {
  redacted: '[redacted]',
  config: CONFIG_PLACEHOLDER,
  debridUrl: '[debrid-url]',
  magnetUrl: '[magnet]',
  magnetText: '[magnet]',
  removedUrl: '[redacted]',
};

export interface ScrubOptions {
  origin?: string;
  resolveRelative?: boolean;
  hash?: (hash: string) => string;
  placeholders?: Partial<ScrubPlaceholders>;
}

const DEBRID = /alldebrid|real-?debrid|torbox|premiumize/i;
const MEDIA_FILE = /\.(m3u8|mkv|mp4)$/i;
const MAGNET_SCHEME = /^magnet:/i;
const MAGNET_IN_TEXT = /magnet:[^\s"'<>]*/gi;
const URL_IN_TEXT = /(?:(?:https?|wss?):\/\/|stremio:)[^\s"'<>]+/gi;
const SHORT_TOKEN_PARAM = /([?&])t=[^&\s"'<>;,]*/g;
const DEBRID_PARAM = /\b((?:all|real)-?debrid\w*|torbox|premiumize|debridoptions)(\s*=\s*)[^\s&"',;}|/]+/gi;
const BEARER = /\bBearer\s+[^\s"'<>,;]+/gi;
const LONG_SEGMENT_IN_TEXT = new RegExp(`/[^\\s/]{${MAX_SEGMENT + 1},}`, 'g');
const SECRET = /(["']?(?:api[_-]?key|access[_-]?token|token|password|passwd|secret)["']?\s*[=:]\s*["']?)[^\s&"',;]+/gi;

type Dropped = { readonly dropped: 'debrid' | 'magnet' | 'other' };
const DROP_DEBRID: Dropped = { dropped: 'debrid' };
const DROP_MAGNET: Dropped = { dropped: 'magnet' };
const DROP_OTHER: Dropped = { dropped: 'other' };

const placeholdersOf = (options: ScrubOptions): ScrubPlaceholders => ({ ...DEFAULT_PLACEHOLDERS, ...options.placeholders });

function scrubUrlCore(raw: string, options: ScrubOptions): string | Dropped {
  const value = raw.trim();
  if (!value) return DROP_OTHER;
  if (DEBRID.test(value)) return DROP_DEBRID;
  if (MAGNET_SCHEME.test(value)) return DROP_MAGNET;
  let url: URL;
  try {
    url = options.resolveRelative && options.origin
      ? new URL(value, options.origin)
      : new URL(value.startsWith('//') ? `https:${value}` : value);
  } catch {
    const path = value.startsWith('/') ? (value.split(/[?#]/, 1)[0] ?? '') : '';
    return path && !MEDIA_FILE.test(path) ? scrubPath(path) : DROP_OTHER;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:' && url.protocol !== 'stremio:') return DROP_OTHER;
  if (MEDIA_FILE.test(url.pathname)) return DROP_OTHER;
  const host = url.hostname.toLowerCase();
  if (options.origin && url.origin === options.origin && !isIpLiteral(host) && !isLocalName(host)) {
    return `${url.origin}${scrubPath(url.pathname)}${options.hash ? options.hash(url.hash) : ''}`;
  }
  return reduceHost(url);
}

export function tryScrubUrl(raw: string, options: ScrubOptions = {}): string | null {
  const result = scrubUrlCore(raw, options);
  return typeof result === 'string' ? result : null;
}

export function scrubUrl(raw: string, options: ScrubOptions = {}): string {
  const result = scrubUrlCore(raw, options);
  if (typeof result === 'string') return result;
  const placeholders = placeholdersOf(options);
  if (result === DROP_DEBRID) return placeholders.debridUrl;
  return result === DROP_MAGNET ? placeholders.magnetUrl : placeholders.removedUrl;
}

export function scrubText(text: string, options: ScrubOptions = {}): string {
  const placeholders = placeholdersOf(options);
  return text
    .replace(MAGNET_IN_TEXT, () => placeholders.magnetText)
    .replace(URL_IN_TEXT, (match) => {
      const trailing = /[.,;:!?)\]}]*$/.exec(match)?.[0] ?? '';
      const core = match.slice(0, match.length - trailing.length);
      return scrubUrl(core, options) + trailing;
    })
    .replace(SHORT_TOKEN_PARAM, (_match, sep: string) => `${sep}t=${placeholders.redacted}`)
    .replace(DEBRID_PARAM, (_match, name: string, eq: string) => `${name}${eq}${placeholders.redacted}`)
    .replace(BEARER, () => `Bearer ${placeholders.redacted}`)
    .replace(LONG_SEGMENT_IN_TEXT, () => `/${placeholders.config}`)
    .replace(SECRET, (_match, prefix: string) => `${prefix}${placeholders.redacted}`);
}
