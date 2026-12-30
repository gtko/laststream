const GB = 1024 ** 3;

export const LIMIT_CHOICES: readonly (number | null)[] = [5 * GB, 10 * GB, 20 * GB, 50 * GB, null];

const DEFAULT_LIMIT_BYTES = 20 * GB;
const PREFIX = 'laststream.downloads.';
const KEY = {
  limit: `${PREFIX}limit`,
  wifi: `${PREFIX}wifi`,
  quality: `${PREFIX}quality`,
  langs: `${PREFIX}langs`,
  asked: `${PREFIX}asked`,
  purge: `${PREFIX}purge`,
  owner: `${PREFIX}owner`,
  deleteAfterWatch: `${PREFIX}deleteAfterWatch`,
  webDestination: `${PREFIX}webDestination`,
} as const;
const NO_LIMIT = 'none';

export interface DownloadSettings {
  limitBytes: number | null;
  wifiOnly: boolean;
  quality?: string;
  langs?: string[];
  asked: boolean;
}

let limitSink: ((bytes: number | null) => void) | null = null;

export function bindDownloadLimit(fn: ((bytes: number | null) => void) | null): void {
  limitSink = fn;
}

function read(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, value);
  } catch {
  }
}

function readLimit(): number | null {
  const raw = read(KEY.limit);
  if (raw === null) return DEFAULT_LIMIT_BYTES;
  if (raw === NO_LIMIT) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_LIMIT_BYTES;
}

function readLangs(): string[] | undefined {
  const raw = read(KEY.langs);
  if (raw === null) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    const langs = Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    return langs.length > 0 ? langs : undefined;
  } catch {
    return undefined;
  }
}

export function getDownloadSettings(): DownloadSettings {
  const quality = read(KEY.quality);
  const langs = readLangs();
  return {
    limitBytes: readLimit(),
    wifiOnly: read(KEY.wifi) === '1',
    ...(quality ? { quality } : {}),
    ...(langs ? { langs } : {}),
    asked: read(KEY.asked) === '1',
  };
}

export function setDownloadSettings(p: Partial<DownloadSettings>): void {
  if (p.limitBytes !== undefined) {
    write(KEY.limit, p.limitBytes === null ? NO_LIMIT : String(Math.max(0, p.limitBytes)));
    limitSink?.(p.limitBytes);
  }
  if (p.wifiOnly !== undefined) write(KEY.wifi, p.wifiOnly ? '1' : '0');
  if (p.quality !== undefined) write(KEY.quality, p.quality ? p.quality : null);
  if (p.langs !== undefined) write(KEY.langs, p.langs.length > 0 ? JSON.stringify(p.langs) : null);
  if (p.asked !== undefined) write(KEY.asked, p.asked ? '1' : null);
}

export function getDeleteAfterWatch(): boolean {
  return read(KEY.deleteAfterWatch) === '1';
}

export function setDeleteAfterWatch(on: boolean): void {
  write(KEY.deleteAfterWatch, on ? '1' : '0');
}

export type WebDestination = 'device' | 'app';

export function getWebDestination(): WebDestination {
  return read(KEY.webDestination) === 'app' ? 'app' : 'device';
}

export function setWebDestination(d: WebDestination): void {
  write(KEY.webDestination, d === 'app' ? 'app' : null);
}

export function markPurgePending(): void {
  write(KEY.purge, '1');
}

export function isPurgePending(): boolean {
  return read(KEY.purge) === '1';
}

export function clearPurgePending(): void {
  write(KEY.purge, null);
}

export function getDownloadsOwner(): string | null {
  return read(KEY.owner) || null;
}

export function setDownloadsOwner(owner: string | null): void {
  write(KEY.owner, owner || null);
}

export function claimDownloadsOwner(identity: string, adoptUnowned = false): boolean {
  const owner = getDownloadsOwner();
  if (identity !== '' && owner === identity) return false;
  if (identity !== '' && owner === null && adoptUnowned) {
    setDownloadsOwner(identity);
    return false;
  }
  markPurgePending();
  setDownloadsOwner(identity || null);
  return true;
}

export function isCellular(): boolean {
  try {
    const connection = (globalThis.navigator as { connection?: { type?: string } } | undefined)?.connection;
    return connection?.type === 'cellular';
  } catch {
    return false;
  }
}
