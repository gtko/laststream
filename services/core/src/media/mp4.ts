const HEADER = 8;

interface MoovLocation {
  offset: number;
  size: number;
  complete: boolean;
}

export interface TopLevelScan {
  moov?: MoovLocation;
  nextOffset?: number;
}

export function isMp4Head(buf: Buffer): boolean {
  return buf.length >= 8 && buf.toString('latin1', 4, 8) === 'ftyp';
}

export function scanTopLevelBoxes(buf: Buffer, base = 0): TopLevelScan {
  let pos = 0;
  while (pos < buf.length) {
    if (buf.length - pos < HEADER) return { nextOffset: base + pos };
    let size = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    let header = HEADER;
    if (size === 1) {
      if (buf.length - pos < 16) return { nextOffset: base + pos };
      size = Number(buf.readBigUInt64BE(pos + 8));
      header = 16;
    }
    if (size === 0) {
      return type === 'moov' ? { moov: { offset: base + pos, size: 0, complete: false } } : {};
    }
    if (size < header) return {};
    const end = pos + size;
    if (type === 'moov') {
      return { moov: { offset: base + pos, size, complete: end <= buf.length } };
    }
    if (end > buf.length) return { nextOffset: base + end };
    pos = end;
  }
  return { nextOffset: base + pos };
}

export function findMoovOffset(buf: Buffer): number | undefined {
  return scanTopLevelBoxes(buf).moov?.offset;
}

interface Mp4Track {
  handler: string;
  language: string;
  codec: string;
  channels?: number;
}

export interface Mp4Info {
  tracks: Mp4Track[];
  durationSec?: number;
}

interface Box {
  type: string;
  payload: number;
  end: number;
  complete: boolean;
}

function* boxes(buf: Buffer, start: number, limit: number): Generator<Box> {
  let pos = start;
  while (pos + HEADER <= limit) {
    let size = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    let header = HEADER;
    if (size === 1) {
      if (pos + 16 > limit) return;
      size = Number(buf.readBigUInt64BE(pos + 8));
      header = 16;
    } else if (size === 0) {
      size = limit - pos;
    }
    if (size < header) return;
    const declaredEnd = pos + size;
    const complete = declaredEnd <= limit;
    yield { type, payload: pos + header, end: Math.min(declaredEnd, limit), complete };
    if (!complete) return;
    pos = declaredEnd;
  }
}

function child(buf: Buffer, parent: Box, type: string): Box | undefined {
  for (const box of boxes(buf, parent.payload, parent.end)) {
    if (box.type === type) return box;
  }
  return undefined;
}

function uint32(buf: Buffer, pos: number, end: number): number | undefined {
  return pos + 4 <= end ? buf.readUInt32BE(pos) : undefined;
}

function readDuration(buf: Buffer, box: Box): number | undefined {
  const version = buf[box.payload] ?? 0;
  const timescalePos = box.payload + (version === 1 ? 20 : 12);
  const timescale = uint32(buf, timescalePos, box.end);
  const durationPos = timescalePos + 4;
  if (timescale === undefined || timescale === 0) return undefined;
  let duration: number | undefined;
  if (version === 1) {
    if (durationPos + 8 <= box.end) duration = buf.readUInt32BE(durationPos) * 2 ** 32 + buf.readUInt32BE(durationPos + 4);
  } else {
    duration = uint32(buf, durationPos, box.end);
  }
  return duration === undefined ? undefined : duration / timescale;
}

function readLanguage(buf: Buffer, mdhd: Box | undefined): string {
  if (mdhd === undefined) return 'und';
  const version = buf[mdhd.payload] ?? 0;
  const pos = mdhd.payload + (version === 1 ? 32 : 20);
  if (pos + 2 > mdhd.end) return 'und';
  const packed = buf.readUInt16BE(pos);
  const letters = [(packed >> 10) & 0x1f, (packed >> 5) & 0x1f, packed & 0x1f].map((value) => value + 0x60);
  if (letters.some((code) => code < 0x61 || code > 0x7a)) return 'und';
  return String.fromCharCode(...letters);
}

function readHandler(buf: Buffer, hdlr: Box): string | undefined {
  const pos = hdlr.payload + 8;
  return pos + 4 <= hdlr.end ? buf.toString('latin1', pos, pos + 4) : undefined;
}

function firstSampleEntry(buf: Buffer, stsd: Box): { start: number; fourcc: string } | undefined {
  const start = stsd.payload + 8;
  if (start + HEADER > stsd.end) return undefined;
  return { start, fourcc: buf.toString('latin1', start + 4, start + 8) };
}

function readChannels(buf: Buffer, entryStart: number, end: number): number | undefined {
  const versionPos = entryStart + 16;
  if (versionPos + 2 > end) return undefined;
  if (buf.readUInt16BE(versionPos) === 2) return undefined;
  const pos = entryStart + 24;
  return pos + 2 <= end ? buf.readUInt16BE(pos) : undefined;
}

function parseTrak(buf: Buffer, trak: Box): Mp4Track | undefined {
  const mdia = child(buf, trak, 'mdia');
  if (mdia === undefined) return undefined;
  const handler = child(buf, mdia, 'hdlr');
  const handlerType = handler === undefined ? undefined : readHandler(buf, handler);
  if (handlerType === undefined) return undefined;
  const minf = child(buf, mdia, 'minf');
  const stbl = minf === undefined ? undefined : child(buf, minf, 'stbl');
  const stsd = stbl === undefined ? undefined : child(buf, stbl, 'stsd');
  const entry = stsd === undefined ? undefined : firstSampleEntry(buf, stsd);
  const track: Mp4Track = {
    handler: handlerType,
    language: readLanguage(buf, child(buf, mdia, 'mdhd')),
    codec: entry?.fourcc ?? '',
  };
  if (entry !== undefined && stsd !== undefined && handlerType === 'soun') {
    const channels = readChannels(buf, entry.start, stsd.end);
    if (channels !== undefined) track.channels = channels;
  }
  return track;
}

export function parseMoov(buf: Buffer): Mp4Info {
  const info: Mp4Info = { tracks: [] };
  const [moov] = boxes(buf, 0, buf.length);
  if (moov === undefined || moov.type !== 'moov') return info;
  for (const box of boxes(buf, moov.payload, moov.end)) {
    if (box.type === 'mvhd') {
      const duration = readDuration(buf, box);
      if (duration !== undefined) info.durationSec = duration;
    } else if (box.type === 'trak') {
      const track = parseTrak(buf, box);
      if (track !== undefined) info.tracks.push(track);
    }
  }
  return info;
}
