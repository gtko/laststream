import { MAX_ID_BYTES, encodeLocated, encodeMesh, type ChannelLike, type RelayFrame } from '../protocol';
import type { RangeSource } from '../host';
import { PIECE_BYTES, PIECE_SHIFT, fromIntervals, pieceBounds, pieceCount, sha256 } from './pieces';

export interface MeshHostOptions {
  fileId?: string;
  pendingMs?: number;
  maxHolders?: number;
  now?: () => number;
  random?: () => number;
}

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export class MeshHostState {
  readonly fileId: string;
  private readonly hashes = new Map<number, Uint8Array>();
  private readonly have = new Map<string, Set<number>>();
  private readonly inflight = new Map<number, { guest: string; at: number }>();
  private readonly pendingMs: number;
  private readonly maxHolders: number;
  private readonly now: () => number;
  private readonly random: () => number;
  redirected = 0;

  constructor(opts: MeshHostOptions = {}) {
    this.fileId = opts.fileId ?? randomId();
    if (new TextEncoder().encode(this.fileId).byteLength > MAX_ID_BYTES) throw new Error('identifiant trop long');
    this.pendingMs = opts.pendingMs ?? 3000;
    this.maxHolders = opts.maxHolders ?? 4;
    this.now = opts.now ?? (() => Date.now());
    this.random = opts.random ?? Math.random;
  }

  wrap(inner: RangeSource): RangeSource {
    return {
      mime: inner.mime,
      size: () => inner.size(),
      read: async (start, end, signal) => {
        const bytes = await inner.read(start, end, signal);
        const size = await inner.size();
        for (let i = Math.ceil(start / PIECE_BYTES); ; i += 1) {
          const b = pieceBounds(i, size);
          if (!b || b.end > end || b.start < start) break;
          if (this.hashes.has(i) || bytes.byteLength !== end - start) continue;
          const piece = bytes.subarray(b.start - start, b.end - start);
          void sha256(piece).then((h) => this.hashes.set(i, h), () => undefined);
        }
        return bytes;
      },
    };
  }

  hashOf(index: number): Uint8Array | null {
    return this.hashes.get(index) ?? null;
  }

  attach(guestId: string, channel: ChannelLike, size: () => Promise<number>): (frame: RelayFrame) => void {
    this.have.set(guestId, new Set());
    const send = (frame: Uint8Array): void => {
      try {
        if (channel.readyState === 'open') channel.send(frame);
      } catch {
      }
    };
    return (frame) => {
      switch (frame.t) {
        case 'mesh_req':
          send(encodeMesh(frame.reqId, PIECE_SHIFT, this.fileId));
          break;
        case 'have':
          void size().then(
            (n) => {
              if (this.have.has(guestId)) this.have.set(guestId, fromIntervals(frame.ranges, pieceCount(n)));
            },
            () => undefined,
          );
          break;
        case 'locate':
          void size().then(
            (n) => {
              if (frame.index >= pieceCount(n)) return;
              const { hash, holders, pending } = this.locate(guestId, frame.index);
              send(encodeLocated(frame.reqId, frame.index, hash, holders, pending));
            },
            () => undefined,
          );
          break;
        default:
          break;
      }
    };
  }

  detach(guestId: string): void {
    this.have.delete(guestId);
    for (const [index, f] of this.inflight) if (f.guest === guestId) this.inflight.delete(index);
  }

  get guests(): string[] {
    return [...this.have.keys()];
  }

  private locate(asker: string, index: number): { hash: Uint8Array | null; holders: string[]; pending: boolean } {
    const hash = this.hashes.get(index) ?? null;
    const holders = [...this.have].filter(([id, set]) => id !== asker && set.has(index)).map(([id]) => id);
    if (holders.length > 0) {
      if (!hash) return { hash: null, holders: [], pending: true };
      holders.sort(() => this.random() - 0.5);
      this.redirected += 1;
      return { hash, holders: holders.slice(0, this.maxHolders), pending: false };
    }
    const t = this.now();
    const f = this.inflight.get(index);
    if (f && f.guest !== asker && t - f.at < this.pendingMs && this.have.has(f.guest)) return { hash, holders: [], pending: true };
    this.inflight.set(index, { guest: asker, at: t });
    return { hash, holders: [], pending: false };
  }
}
