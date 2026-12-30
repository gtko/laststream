export const PAIR_ID = /^[A-Za-z0-9_-]{22}$/;
export const REMOTE_WS_PATH = /^\/remote\/([A-Za-z0-9_-]{22})\/ws$/;
export const TOKEN = /^[A-Za-z0-9_-]{43}$/;
export const PAIR_KEY = /^[A-Za-z0-9_-]{22}$/;

export const ARM_TTL_MS = 5 * 60_000;
export const REMOTE_IDLE_MS = 12 * 3_600_000;
export const SCREEN_IDLE_MS = 30 * 24 * 3_600_000;
export const MAX_REMOTES = 4;
export const MAX_FRAME_CHARS = 16_000;
const NAME_MAX = 40;

export const REMOTE_CLOSE = {
  unauthorized: 4001,
  revoked: 4003,
  flood: 4008,
  replaced: 4009,
  ended: 4010,
} as const;

type NavDir = 'up' | 'down' | 'left' | 'right';

export type RemoteCommand =
  | { a: 'nav'; d: NavDir }
  | { a: 'ok' }
  | { a: 'back' }
  | { a: 'home' }
  | { a: 'search'; q: string }
  | { a: 'play' }
  | { a: 'pause' }
  | { a: 'toggle' }
  | { a: 'seek'; by: number }
  | { a: 'seekTo'; t: number }
  | { a: 'vol'; v: number }
  | { a: 'mute'; on: boolean }
  | { a: 'audio'; id: string }
  | { a: 'sub'; id: string | null }
  | { a: 'next' }
  | { a: 'skip' }
  | { a: 'stop' }
  | { a: 'browse'; r: number }
  | { a: 'find'; q: string; r: number }
  | { a: 'detail'; key: string; r: number }
  | { a: 'open'; key: string; play: boolean }
  | { a: 'text'; v: string; n: number; go: boolean };

const SIMPLE = new Set(['ok', 'back', 'home', 'play', 'pause', 'toggle', 'next', 'skip', 'stop']);
const DIRS = new Set(['up', 'down', 'left', 'right']);
const SEARCH_MAX = 200;
export const TEXT_MAX = 2_000;
const TRACK_ID_MAX = 100;
const TITLE_KEY = /^(movie|tv):\d{1,9}$/;

const finite = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : undefined;

function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = [...value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')].slice(0, max).join('');
  return text;
}

export function parseCommand(input: unknown): RemoteCommand | undefined {
  if (typeof input !== 'object' || input === null) return undefined;
  const c = input as Record<string, unknown>;
  const a = c.a;
  if (typeof a !== 'string') return undefined;
  if (SIMPLE.has(a)) return { a } as RemoteCommand;
  switch (a) {
    case 'nav':
      return typeof c.d === 'string' && DIRS.has(c.d) ? { a, d: c.d as NavDir } : undefined;
    case 'search': {
      const q = cleanText(c.q, SEARCH_MAX);
      return q === undefined ? undefined : { a, q };
    }
    case 'seek': {
      const by = finite(c.by, -3_600, 3_600);
      return by === undefined ? undefined : { a, by };
    }
    case 'seekTo': {
      const t = finite(c.t, 0, 1_000_000);
      return t === undefined ? undefined : { a, t };
    }
    case 'vol': {
      const v = finite(c.v, 0, 1);
      return v === undefined ? undefined : { a, v };
    }
    case 'mute':
      return typeof c.on === 'boolean' ? { a, on: c.on } : undefined;
    case 'audio':
      return typeof c.id === 'string' && c.id.length > 0 && c.id.length <= TRACK_ID_MAX ? { a, id: c.id } : undefined;
    case 'sub':
      if (c.id === null) return { a, id: null };
      return typeof c.id === 'string' && c.id.length > 0 && c.id.length <= TRACK_ID_MAX ? { a, id: c.id } : undefined;
    case 'text':
      return parseTextCommand(c);
    default:
      return parseBrowseCommand(a, c);
  }
}

function parseTextCommand(c: Record<string, unknown>): RemoteCommand | undefined {
  const v = cleanText(c.v, TEXT_MAX);
  const n = finite(c.n, 0, 1_000_000_000);
  return v === undefined || n === undefined ? undefined : { a: 'text', v, n, go: c.go === true };
}

function parseBrowseCommand(a: string, c: Record<string, unknown>): RemoteCommand | undefined {
  const r = finite(c.r, 0, 1_000_000_000);
  const key = typeof c.key === 'string' && TITLE_KEY.test(c.key) ? c.key : undefined;
  switch (a) {
    case 'browse':
      return r === undefined ? undefined : { a, r };
    case 'find': {
      const q = cleanText(c.q, SEARCH_MAX);
      return q === undefined || r === undefined ? undefined : { a, q, r };
    }
    case 'detail':
      return key === undefined || r === undefined ? undefined : { a, key, r };
    case 'open':
      return key === undefined ? undefined : { a, key, play: c.play === true };
    default:
      return undefined;
  }
}

export function cleanName(value: unknown): string {
  const text = cleanText(value, NAME_MAX)?.trim().replace(/\s+/g, ' ') ?? '';
  return text === '' ? 'Téléphone' : text;
}

export type ScreenMessage = { t: 'arm' } | { t: 'state'; s: Record<string, unknown> } | { t: 'data'; rid: string; d: Record<string, unknown> } | { t: 'revoke'; rid: string } | { t: 'revokeAll' } | { t: 'ping' };
export type PhoneMessage = { t: 'cmd'; c: RemoteCommand } | { t: 'ping' };

function parseFrame(raw: string): Record<string, unknown> | undefined {
  if (raw.length > MAX_FRAME_CHARS) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function parseData(m: Record<string, unknown>): ScreenMessage | undefined {
  const ok = typeof m.rid === 'string' && m.rid.length > 0 && m.rid.length <= 64 && typeof m.d === 'object' && m.d !== null && !Array.isArray(m.d);
  return ok ? { t: 'data', rid: m.rid as string, d: m.d as Record<string, unknown> } : undefined;
}

export function parseScreenMessage(raw: string): ScreenMessage | undefined {
  const m = parseFrame(raw);
  if (m === undefined) return undefined;
  switch (m.t) {
    case 'arm':
    case 'revokeAll':
    case 'ping':
      return { t: m.t };
    case 'state':
      return typeof m.s === 'object' && m.s !== null && !Array.isArray(m.s) ? { t: 'state', s: m.s as Record<string, unknown> } : undefined;
    case 'revoke':
      return typeof m.rid === 'string' && m.rid.length <= 64 ? { t: 'revoke', rid: m.rid } : undefined;
    case 'data':
      return parseData(m);
    default:
      return undefined;
  }
}

export function parsePhoneMessage(raw: string): PhoneMessage | undefined {
  const m = parseFrame(raw);
  if (m === undefined) return undefined;
  if (m.t === 'ping') return { t: 'ping' };
  if (m.t !== 'cmd') return undefined;
  const c = parseCommand(m.c);
  return c === undefined ? undefined : { t: 'cmd', c };
}
