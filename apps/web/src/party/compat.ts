import { capsFromMask, type DecodeCap } from '../relay/protocol';
import { tn } from '../i18n';

export interface FileCodecs {
  video: DecodeCap | null;
  audio: DecodeCap | 'truehd' | null;
}

export interface SourceLike {
  index?: number;
  playable?: boolean;
  client?: boolean;
  filename?: string;
  codec?: string;
  audio?: string;
  sizeBytes?: number;
  stream?: { infoHash?: string; fileIdx?: number; url?: string; behaviorHints?: { filename?: string; videoSize?: number } } | null;
}

export interface GuestStatus {
  id: string;
  caps: readonly DecodeCap[] | null;
}

export type GuestVerdict = 'ok' | 'no-audio' | 'unplayable';

const CODEC_LABEL: Record<DecodeCap | 'truehd', string> = {
  truehd: 'TrueHD',
  h264: 'H.264',
  hevc: 'HEVC',
  av1: 'AV1',
  vp9: 'VP9',
  aac: 'AAC',
  opus: 'Opus',
  ac3: 'AC-3',
  eac3: 'E-AC-3',
  dts: 'DTS',
  flac: 'FLAC',
};

const VIDEO_PATTERNS: ReadonlyArray<readonly [DecodeCap, RegExp]> = [
  ['hevc', /\b(?:x265|h\.?265|hevc)\b/i],
  ['h264', /\b(?:x264|h\.?264|avc)\b/i],
  ['av1', /\bav1\b/i],
  ['vp9', /\bvp9\b/i],
];

const AUDIO_PATTERNS: ReadonlyArray<readonly [DecodeCap, RegExp]> = [
  ['eac3', /\b(?:e-?ac-?3|ec-?3|ddp(?=\d|\b)|dd\+|dolby digital\s*plus|atmos)/i],
  ['ac3', /\b(?:ac-?3|dd(?=\d|\b)|dolby digital)/i],
  ['dts', /\bdts(?:[-\s:]?(?:hd|x|ma|es))?\b/i],
  ['aac', /\baac(?=\d|\.|\b)/i],
  ['opus', /\bopus\b/i],
  ['flac', /\bflac\b/i],
];

const TRUEHD = /\btrue-?hd\b/i;

function firstMatch<C extends DecodeCap>(text: string, patterns: ReadonlyArray<readonly [C, RegExp]>): C | null {
  let best: C | null = null;
  let bestAt = Number.POSITIVE_INFINITY;
  for (const [codec, re] of patterns) {
    const m = re.exec(text);
    if (m && m.index < bestAt) {
      best = codec;
      bestAt = m.index;
    }
  }
  return best;
}

export function parseSourceCodecs(text: string): FileCodecs {
  const video = firstMatch(text, VIDEO_PATTERNS);
  const audio = TRUEHD.test(text) ? null : firstMatch(text, AUDIO_PATTERNS);
  return { video, audio };
}

function sourceCodecText(view: SourceLike | null | undefined): string {
  if (!view) return '';
  return [view.codec, view.audio, view.filename, view.stream?.behaviorHints?.filename].filter(Boolean).join(' ');
}

export function fileCodecsOf(view: SourceLike | null | undefined): FileCodecs {
  return parseSourceCodecs(sourceCodecText(view));
}

export function verdictOf(file: FileCodecs, caps: readonly DecodeCap[]): GuestVerdict {
  const has = (codec: string): boolean => (caps as readonly string[]).includes(codec);
  if (file.video && !has(file.video)) return 'unplayable';
  if (file.audio && !has(file.audio)) return 'no-audio';
  return 'ok';
}

export function compatWarning(file: FileCodecs, guests: readonly GuestStatus[]): string | null {
  let unplayable = 0;
  let noAudio = 0;
  for (const g of guests) {
    if (!g.caps) continue;
    const v = verdictOf(file, g.caps);
    if (v === 'unplayable') unplayable += 1;
    else if (v === 'no-audio') noAudio += 1;
  }
  const parts: string[] = [];
  if (unplayable > 0 && file.video) {
    parts.push(
      tn(unplayable, '{n} invité ne peut pas lire cette vidéo ({codec})', '{n} invités ne peuvent pas lire cette vidéo ({codec})', { codec: CODEC_LABEL[file.video] }),
    );
  }
  if (noAudio > 0 && file.audio) {
    parts.push(tn(noAudio, '{n} invité n’aura pas le son ({codec})', '{n} invités n’auront pas le son ({codec})', { codec: CODEC_LABEL[file.audio] }));
  }
  return parts.length ? parts.join(' · ') : null;
}

export function isStreamable(view: SourceLike): boolean {
  return view.playable !== false && !view.client && !view.stream?.infoHash && !/^magnet:/i.test(view.stream?.url ?? '');
}

export function audioKnown(view: SourceLike): boolean {
  return fileCodecsOf(view).audio !== null;
}

function isCompatibleFile(file: FileCodecs, guests: readonly GuestStatus[]): boolean {
  if (!file.video && !file.audio) return false;
  return guests.every((g) => g.caps === null || verdictOf(file, g.caps) === 'ok');
}

export function isCompatibleSource(view: SourceLike, guests: readonly GuestStatus[], codecs?: FileCodecs | null): boolean {
  return isStreamable(view) && isCompatibleFile(codecs ?? fileCodecsOf(view), guests);
}

function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: () => void = () => undefined): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      onTimeout();
      resolve(null);
    }, ms);
  });
  const value = p.then((v) => v, () => null);
  return Promise.race([value, timeout]).finally(() => clearTimeout(timer));
}

export interface ChoiceResult<V> {
  view: V;
  codecs: FileCodecs | null;
  source: 'header' | 'name';
}

export async function chooseCompatibleSource<V extends SourceLike>(
  views: readonly V[],
  guests: readonly GuestStatus[],
  currentIndex: number | null,
  probe: (view: V, signal: AbortSignal) => Promise<FileCodecs | null>,
  opts: { probeLimit?: number; timeoutMs?: number } = {},
): Promise<ChoiceResult<V> | null> {
  if (!guests.some((g) => g.caps !== null)) return null;
  const limit = opts.probeLimit ?? 3;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const pool = views.filter((v) => v.index !== currentIndex && isStreamable(v));
  const rejected = new Set<V>();
  for (const v of pool.slice(0, limit)) {
    const ctl = new AbortController();
    const codecs = await withTimeout(probe(v, ctl.signal), timeoutMs, () => ctl.abort());
    if (!codecs) continue;
    if (isCompatibleFile(codecs, guests)) return { view: v, codecs, source: 'header' };
    rejected.add(v);
  }
  const named = pickCompatibleSource(views.filter((v) => v.index !== currentIndex && !rejected.has(v)), guests, null);
  return named ? { view: named, codecs: null, source: 'name' } : null;
}

export function pickCompatibleSource<V extends SourceLike>(views: readonly V[], guests: readonly GuestStatus[], currentIndex: number | null): V | null {
  if (!guests.some((g) => g.caps !== null)) return null;
  let best: V | null = null;
  let bestRank = -1;
  for (const v of views) {
    if (currentIndex !== null && v.index === currentIndex) continue;
    if (!isCompatibleSource(v, guests)) continue;
    const file = fileCodecsOf(v);
    const known = (file.video ? 1 : 0) + (file.audio ? 1 : 0);
    const rank = known * 2 + (file.audio ? 1 : 0);
    if (rank > bestRank) {
      best = v;
      bestRank = rank;
    }
  }
  return best;
}

export function guestStatuses(
  participants: ReadonlyArray<{ username: string; guest?: boolean; peerId?: string }>,
  caps: ReadonlyMap<string, number>,
): GuestStatus[] {
  return participants
    .filter((p) => p.guest)
    .map((p) => {
      const mask = p.peerId !== undefined ? caps.get(p.peerId) : undefined;
      return { id: p.username, caps: mask === undefined ? null : capsFromMask(mask) };
    });
}
