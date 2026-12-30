import { createHash } from 'node:crypto';

export const MAX_TORRENT_BYTES = 5 * 1024 * 1024;
const MAX_DEPTH = 32;
export const MAX_FILES = 20_000;

const MAX_INTEGER_CHARS = 20;
const MAX_LENGTH_DIGITS = 10;
const MAX_NAME_CHARS = 1_024;
const INTEGER_PATTERN = /^-?(0|[1-9][0-9]*)$/;
const LENGTH_PATTERN = /^(0|[1-9][0-9]*)$/;
const TAG_INTEGER = 0x69;
const TAG_LIST = 0x6c;
const TAG_DICT = 0x64;
const TAG_END = 0x65;
const TAG_COLON = 0x3a;

export type TorrentErrorCode = 'malformed' | 'too_deep' | 'too_large' | 'too_many_files';

export class TorrentFormatError extends Error {
  readonly code: TorrentErrorCode;

  constructor(code: TorrentErrorCode, message: string) {
    super(message);
    this.name = 'TorrentFormatError';
    this.code = code;
  }
}

export interface TorrentFile {
  idx: number;
  path: string;
  size: number;
}

export interface TorrentInfo {
  infoHash: string;
  name: string;
  private: boolean;
  files: TorrentFile[];
  totalSize: number;
}

type BencodeValue = number | Buffer | BencodeValue[] | BencodeDict;
type BencodeDict = Map<string, BencodeValue>;

interface Span {
  start: number;
  end: number;
}

function malformed(detail: string): TorrentFormatError {
  return new TorrentFormatError('malformed', `bencode invalide : ${detail}`);
}

function checkDepth(depth: number): void {
  if (depth > MAX_DEPTH) throw new TorrentFormatError('too_deep', 'imbrication trop profonde');
}

class Reader {
  private readonly buf: Buffer;
  private pos = 0;
  infoSpan: Span | undefined = undefined;

  constructor(buf: Buffer) {
    this.buf = buf;
  }

  get position(): number {
    return this.pos;
  }

  value(depth: number): BencodeValue {
    const tag = this.peek();
    if (tag === TAG_INTEGER) return this.integer();
    if (tag === TAG_LIST) return this.list(depth);
    if (tag === TAG_DICT) return this.dict(depth);
    if (tag >= 0x30 && tag <= 0x39) return this.bytes();
    throw malformed('type inconnu');
  }

  private peek(): number {
    if (this.pos >= this.buf.length) throw malformed('fin de données inattendue');
    return this.buf[this.pos] ?? 0;
  }

  private integer(): number {
    const start = this.pos + 1;
    const limit = Math.min(this.buf.length, start + MAX_INTEGER_CHARS + 1);
    let end = -1;
    for (let i = start; i < limit; i += 1) {
      if (this.buf[i] === TAG_END) {
        end = i;
        break;
      }
    }
    if (end < 0) throw malformed('entier non terminé');
    const text = this.buf.toString('latin1', start, end);
    if (!INTEGER_PATTERN.test(text) || text === '-0') throw malformed('entier non canonique');
    const value = Number(text);
    if (!Number.isSafeInteger(value)) throw malformed('entier hors limites');
    this.pos = end + 1;
    return value;
  }

  private bytes(): Buffer {
    const start = this.pos;
    const limit = Math.min(this.buf.length, start + MAX_LENGTH_DIGITS + 1);
    let colon = -1;
    for (let i = start; i < limit; i += 1) {
      if (this.buf[i] === TAG_COLON) {
        colon = i;
        break;
      }
    }
    if (colon < 0) throw malformed('longueur de chaîne invalide');
    const digits = this.buf.toString('latin1', start, colon);
    if (!LENGTH_PATTERN.test(digits)) throw malformed('longueur de chaîne invalide');
    const length = Number(digits);
    const from = colon + 1;
    if (from + length > this.buf.length) throw malformed('chaîne tronquée');
    this.pos = from + length;
    return this.buf.subarray(from, this.pos);
  }

  private list(depth: number): BencodeValue[] {
    checkDepth(depth);
    this.pos += 1;
    const items: BencodeValue[] = [];
    while (this.peek() !== TAG_END) items.push(this.value(depth + 1));
    this.pos += 1;
    return items;
  }

  private dict(depth: number): BencodeDict {
    checkDepth(depth);
    this.pos += 1;
    const entries: BencodeDict = new Map();
    while (this.peek() !== TAG_END) {
      const tag = this.peek();
      if (tag < 0x30 || tag > 0x39) throw malformed('clé de dictionnaire invalide');
      const key = this.bytes().toString('latin1');
      if (entries.has(key)) throw malformed('clé dupliquée');
      const valueStart = this.pos;
      const value = this.value(depth + 1);
      if (depth === 1 && key === 'info') this.infoSpan = { start: valueStart, end: this.pos };
      entries.set(key, value);
    }
    this.pos += 1;
    return entries;
  }
}

function cleanText(bytes: Buffer): string {
  const text = new TextDecoder('utf-8').decode(bytes);
  const printable = [...text].filter((char) => {
    const code = char.charCodeAt(0);
    return code >= 0x20 && code !== 0x7f;
  });
  return printable.join('').trim().slice(0, MAX_NAME_CHARS);
}

function textOf(value: BencodeValue | undefined): string | undefined {
  return Buffer.isBuffer(value) ? cleanText(value) : undefined;
}

function fileOf(entry: BencodeValue, idx: number): TorrentFile {
  if (!(entry instanceof Map)) throw malformed('entrée de fichier invalide');
  const size = entry.get('length');
  if (typeof size !== 'number' || size < 0) throw malformed('taille de fichier invalide');
  const parts = entry.get('path.utf-8') ?? entry.get('path');
  if (!Array.isArray(parts)) throw malformed('chemin de fichier invalide');
  const segments = parts.map((part) => {
    if (!Buffer.isBuffer(part)) throw malformed('segment de chemin invalide');
    return cleanText(part);
  });
  const path = segments.filter((segment) => segment !== '' && segment !== '.' && segment !== '..').join('/');
  return { idx, path: path === '' ? `fichier-${idx + 1}` : path.slice(0, MAX_NAME_CHARS), size };
}

function describeInfo(info: BencodeDict, infoHash: string): TorrentInfo {
  const name = textOf(info.get('name.utf-8')) ?? textOf(info.get('name'));
  if (name === undefined) throw malformed('nom absent');
  const isPrivate = info.get('private') === 1;

  const fileList = info.get('files');
  let files: TorrentFile[];
  if (Array.isArray(fileList)) {
    if (fileList.length > MAX_FILES) throw new TorrentFormatError('too_many_files', 'trop de fichiers');
    files = fileList.map((entry, idx) => fileOf(entry, idx));
  } else {
    const length = info.get('length');
    if (typeof length !== 'number' || length < 0) throw malformed('taille absente');
    files = [{ idx: 0, path: name, size: length }];
  }

  let totalSize = 0;
  for (const file of files) totalSize += file.size;
  if (!Number.isSafeInteger(totalSize)) throw malformed('taille totale hors limites');
  return { infoHash, name, private: isPrivate, files, totalSize };
}

export function parseTorrent(input: Uint8Array): TorrentInfo {
  if (input.byteLength > MAX_TORRENT_BYTES) throw new TorrentFormatError('too_large', 'torrent trop volumineux');
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const reader = new Reader(buf);
  const root = reader.value(1);
  if (reader.position !== buf.length) throw malformed('données en trop');
  if (!(root instanceof Map)) throw malformed('dictionnaire racine attendu');
  const info = root.get('info');
  const span = reader.infoSpan;
  if (span === undefined || !(info instanceof Map)) throw malformed('dictionnaire info absent');
  const infoHash = createHash('sha1').update(buf.subarray(span.start, span.end)).digest('hex');
  return describeInfo(info, infoHash);
}
