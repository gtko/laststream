import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

export interface PlayCopy {
  infoHash?: string;
  fileIdx?: number;
  url?: string;
  filename?: string;
  size?: number;
  guid?: string;
  kind?: 'hoster';
  privateTorrent?: true;
}

export interface EncodeCopiesOptions {
  secret: string;
  season?: number;
  episode?: number;
  releasedAt?: string;
  ageFr?: number;
  maxCopies?: number;
}

export interface DecodedCopies {
  copies: PlayCopy[];
  season?: number;
  episode?: number;
  releasedAt?: string;
  ageFr?: number;
}

const HKDF_INFO = 'lastaddon/play/copies/v1';
const TAG_BYTES = 16;
const DEFAULT_MAX_COPIES = 8;
const MAX_DECODED_COPIES = 64;
const MAX_TOKEN_LENGTH = 4 * 1024;
const MAX_FILE_IDX = 1_000_000;
const MAX_SEASON_EPISODE = 9_999;
const MAX_URL_LENGTH = 2048;
const MAX_FILENAME_LENGTH = 512;
const MAX_GUID_LENGTH = 512;
const MAX_RELEASED_AT_LENGTH = 64;
const MAX_AGE_FR = 99;
const INFO_HASH_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

interface CompactCopy {
  h?: string;
  i?: number;
  u?: string;
  f?: string;
  z?: number;
  g?: string;
  k?: 'hoster';
  p?: 1;
}

interface CompactBody {
  c: CompactCopy[];
  s?: number;
  e?: number;
  r?: string;
  a?: number;
}

function deriveKey(secret: string): Buffer {
  if (secret.length === 0) throw new RangeError('secret vide');
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.alloc(0), HKDF_INFO, 32));
}

function tagOf(key: Buffer, encodedPayload: string): Buffer {
  return createHmac('sha256', key).update(encodedPayload, 'utf8').digest().subarray(0, TAG_BYTES);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInteger(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function isBoundedString(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

function isIsoDate(value: unknown): value is string {
  return (
    isBoundedString(value, MAX_RELEASED_AT_LENGTH) &&
    ISO_DATE_PATTERN.test(value) &&
    !Number.isNaN(Date.parse(value))
  );
}

function toCompact(copy: PlayCopy): CompactCopy {
  const compact: CompactCopy = {};
  if (copy.infoHash !== undefined) compact.h = copy.infoHash;
  if (copy.fileIdx !== undefined) compact.i = copy.fileIdx;
  if (copy.url !== undefined) compact.u = copy.url;
  if (copy.filename !== undefined) compact.f = copy.filename;
  if (copy.size !== undefined) compact.z = copy.size;
  if (copy.guid !== undefined) compact.g = copy.guid;
  if (copy.kind !== undefined) compact.k = copy.kind;
  if (copy.privateTorrent === true) compact.p = 1;
  return compact;
}

function copyFromCompact(value: unknown): PlayCopy | undefined {
  if (!isRecord(value)) return undefined;
  const { h, i, u, f, z, g, k, p } = value;
  const copy: PlayCopy = {};
  if (h !== undefined) {
    if (typeof h !== 'string' || !INFO_HASH_PATTERN.test(h)) return undefined;
    copy.infoHash = h;
  }
  if (i !== undefined) {
    if (!isInteger(i, 0, MAX_FILE_IDX)) return undefined;
    copy.fileIdx = i;
  }
  if (u !== undefined) {
    if (!isBoundedString(u, MAX_URL_LENGTH)) return undefined;
    copy.url = u;
  }
  if (f !== undefined) {
    if (!isBoundedString(f, MAX_FILENAME_LENGTH)) return undefined;
    copy.filename = f;
  }
  if (z !== undefined) {
    if (!isInteger(z, 0, Number.MAX_SAFE_INTEGER)) return undefined;
    copy.size = z;
  }
  if (g !== undefined) {
    if (!isBoundedString(g, MAX_GUID_LENGTH)) return undefined;
    copy.guid = g;
  }
  if (k !== undefined) {
    if (k !== 'hoster') return undefined;
    copy.kind = 'hoster';
  }
  if (p !== undefined) {
    if (p !== 1) return undefined;
    copy.privateTorrent = true;
  }
  if (copy.kind === 'hoster' && copy.url === undefined) return undefined;
  if (copy.privateTorrent === true && (copy.infoHash === undefined || copy.guid === undefined)) return undefined;
  return copy.infoHash !== undefined || copy.url !== undefined ? copy : undefined;
}

function sealed(body: CompactBody, key: Buffer): string {
  const encodedPayload = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  return `${encodedPayload}.${tagOf(key, encodedPayload).toString('base64url')}`;
}

function checkEpisodePart(value: number | undefined, name: string): void {
  if (value !== undefined && !isInteger(value, 0, MAX_SEASON_EPISODE)) {
    throw new RangeError(`${name} invalide (entier de 0 à ${MAX_SEASON_EPISODE})`);
  }
}

export function encodeCopiesToken(copies: readonly PlayCopy[], options: EncodeCopiesOptions): string {
  const { secret, season, episode, releasedAt, ageFr } = options;
  const maxCopies = options.maxCopies ?? DEFAULT_MAX_COPIES;
  if (!isInteger(maxCopies, 1, MAX_DECODED_COPIES)) {
    throw new RangeError(`maxCopies invalide (entier de 1 à ${MAX_DECODED_COPIES})`);
  }
  checkEpisodePart(season, 'saison');
  checkEpisodePart(episode, 'épisode');
  if (releasedAt !== undefined && !isIsoDate(releasedAt)) throw new RangeError('date de sortie invalide (ISO 8601)');
  if (ageFr !== undefined && !isInteger(ageFr, 0, MAX_AGE_FR)) {
    throw new RangeError(`âge invalide (entier de 0 à ${MAX_AGE_FR})`);
  }

  const valid = copies.flatMap((copy) => {
    const compact = toCompact(copy);
    return copyFromCompact(compact) === undefined ? [] : [compact];
  });
  const key = deriveKey(secret);
  for (let count = Math.min(valid.length, maxCopies); count >= 1; count--) {
    const body: CompactBody = { c: valid.slice(0, count) };
    if (season !== undefined) body.s = season;
    if (episode !== undefined) body.e = episode;
    if (releasedAt !== undefined) body.r = releasedAt;
    if (ageFr !== undefined) body.a = ageFr;
    const token = sealed(body, key);
    if (token.length <= MAX_TOKEN_LENGTH) return token;
  }
  throw new RangeError('aucune copie utilisable ne tient dans le jeton');
}

function decodeBody(body: unknown): DecodedCopies | null {
  const entries = isRecord(body) ? body.c : undefined;
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > MAX_DECODED_COPIES) return null;
  const copies: PlayCopy[] = [];
  for (const entry of entries) {
    const copy = copyFromCompact(entry);
    if (copy === undefined) return null;
    copies.push(copy);
  }
  const result: DecodedCopies = { copies };
  const season = isRecord(body) ? body.s : undefined;
  if (season !== undefined) {
    if (!isInteger(season, 0, MAX_SEASON_EPISODE)) return null;
    result.season = season;
  }
  const episode = isRecord(body) ? body.e : undefined;
  if (episode !== undefined) {
    if (!isInteger(episode, 0, MAX_SEASON_EPISODE)) return null;
    result.episode = episode;
  }
  const releasedAt = isRecord(body) ? body.r : undefined;
  if (releasedAt !== undefined) {
    if (!isIsoDate(releasedAt)) return null;
    result.releasedAt = releasedAt;
  }
  const ageFr = isRecord(body) ? body.a : undefined;
  if (ageFr !== undefined) {
    if (!isInteger(ageFr, 0, MAX_AGE_FR)) return null;
    result.ageFr = ageFr;
  }
  return result;
}

export function decodeCopiesToken(token: string, secret: string): DecodedCopies | null {
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH) return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || token.indexOf('.', dot + 1) !== -1) return null;
  const encodedPayload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (!BASE64URL_PATTERN.test(encodedPayload) || !BASE64URL_PATTERN.test(signature)) return null;

  const given = Buffer.from(signature, 'base64url');
  const expected = tagOf(deriveKey(secret), encodedPayload);
  if (given.length !== TAG_BYTES || !timingSafeEqual(given, expected)) return null;

  let body: unknown;
  try {
    body = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  return decodeBody(body);
}
