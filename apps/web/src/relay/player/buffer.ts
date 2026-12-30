import type { ByteSourceStats, RangeReader } from './types';

export const AUDIO_DECODED_AHEAD_SEC = 3.5;

export const GUEST_BUFFER_TARGET_SEC = 30;

export const GUEST_BUFFER_MAX_BYTES = 256 * 1024 * 1024;

const CHUNK_BYTES = 2 * 1024 * 1024;
const BOOTSTRAP_BYTES = 8 * 1024 * 1024;
const BEHIND_BYTES = CHUNK_BYTES;
const RETRY_MS = 1000;

export interface AudioAnchor {
  media: number;
  clock: number;
}

export interface SegmentPlacement {
  when: number;
  offset: number;
  skipped: boolean;
}

export function placeSegment(
  anchor: AudioAnchor,
  rate: number,
  startFrame: number,
  frames: number,
  clockNow: number,
): SegmentPlacement {
  let when = anchor.clock + (startFrame / rate - anchor.media);
  if (when >= clockNow) return { when, offset: 0, skipped: false };
  const late = Math.min(frames, Math.round((clockNow - when) * rate));
  if (late >= frames) return { when: clockNow, offset: frames / rate, skipped: true };
  when = clockNow;
  return { when, offset: late / rate, skipped: false };
}

interface Chunk {
  start: number;
  end: number;
  bytes: Uint8Array;
}

export interface ReadAheadOptions {
  targetSec: number;
  maxBytes: number;
  chunkBytes?: number;
  now?: () => number;
}

export class ReadAheadReader implements RangeReader {
  private readonly targetSec: number;
  private readonly maxBytes: number;
  private readonly chunkBytes: number;
  private readonly now: () => number;
  private chunks: Chunk[] = [];
  private held = 0;
  private frontier = 0;
  private bytesPerSec = 0;
  private fileSize = 0;
  private positionSec = 0;
  private generation = 0;
  private activeGen: number | null = null;
  private retryAt = 0;
  private closed = false;

  constructor(
    private readonly source: RangeReader,
    options: ReadAheadOptions,
  ) {
    this.targetSec = options.targetSec;
    this.maxBytes = options.maxBytes;
    this.chunkBytes = options.chunkBytes ?? CHUNK_BYTES;
    this.now = options.now ?? (() => Date.now());
  }

  size(): Promise<number> {
    return this.source.size();
  }

  read(start: number, end: number): Promise<Uint8Array> {
    const hit = this.find(start, end);
    if (hit) return Promise.resolve(hit);
    return this.source.read(start, end);
  }

  bytesStats(): ByteSourceStats {
    return this.source.bytesStats?.() ?? { bytesFromHost: 0, bytesFromPeers: 0 };
  }

  get bufferedBytes(): number {
    return this.held;
  }

  setTimeline(durationSec: number, size: number): void {
    this.fileSize = size;
    this.bytesPerSec = durationSec > 0 && size > 0 ? size / durationSec : 0;
    this.kick();
  }

  aheadSec(positionSec: number): number {
    if (this.bytesPerSec <= 0) return 0;
    return Math.max(0, this.frontier / this.bytesPerSec - positionSec);
  }

  setPosition(positionSec: number): void {
    if (this.closed) return;
    this.positionSec = positionSec;
    if (this.bytesPerSec <= 0) return;
    const posBytes = Math.floor(Math.min(this.fileSize, Math.max(0, positionSec * this.bytesPerSec)));
    const windowStart = this.chunks[0]?.start ?? this.frontier;
    if (posBytes < windowStart || posBytes > this.frontier) {
      this.chunks = [];
      this.held = 0;
      this.frontier = posBytes;
      this.generation++;
    } else {
      for (let head = this.chunks[0]; head && head.end <= posBytes - BEHIND_BYTES; head = this.chunks[0]) {
        this.chunks.shift();
        this.held -= head.bytes.byteLength;
      }
    }
    this.kick();
  }

  close(): void {
    this.closed = true;
    this.chunks = [];
    this.held = 0;
    this.generation++;
  }

  private find(start: number, end: number): Uint8Array | null {
    for (const chunk of this.chunks) {
      if (chunk.start <= start && end <= chunk.end) return chunk.bytes.slice(start - chunk.start, end - chunk.start);
    }
    return null;
  }

  private kick(): void {
    if (this.closed || this.fileSize <= 0 || this.activeGen === this.generation || this.now() < this.retryAt) return;
    const gen = this.generation;
    this.activeGen = gen;
    void this.pump(gen);
  }

  private wantsMore(): boolean {
    if (this.frontier >= this.fileSize) return false;
    if (this.held + this.chunkBytes > this.maxBytes) return false;
    if (this.bytesPerSec <= 0) return this.frontier < BOOTSTRAP_BYTES;
    return this.aheadSec(this.positionSec) < this.targetSec;
  }

  private async pump(gen: number): Promise<void> {
    try {
      while (!this.closed && gen === this.generation && this.wantsMore()) {
        const start = this.frontier;
        const end = Math.min(this.fileSize, start + this.chunkBytes);
        const bytes = await this.source.read(start, end);
        if (this.closed || gen !== this.generation) return;
        this.chunks.push({ start, end, bytes });
        this.held += bytes.byteLength;
        this.frontier = end;
      }
    } catch {
      this.retryAt = this.now() + RETRY_MS;
    } finally {
      if (this.activeGen === gen) this.activeGen = null;
    }
  }
}
