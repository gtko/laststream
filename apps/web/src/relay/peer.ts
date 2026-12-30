import { DEFAULT_UPLOAD_MBPS, RangeServer, type RangeServerOptions, type RangeSource, UploadBudget, type UploadStats, mbpsToBytesPerSec } from './host';
import type { MeshHostState } from './mesh/hostState';
import { RELAY_CHANNEL_LABEL, RelayError, type ChannelLike } from './protocol';

const STUN_URL = 'stun:stun.cloudflare.com:3478';
const CONNECT_TIMEOUT_MS = 20_000;
const MAX_SDP_CHARS = 32 * 1024;

export interface TurnConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export function buildIceServers(turn?: TurnConfig | null): RTCIceServer[] {
  const servers: RTCIceServer[] = [{ urls: STUN_URL }];
  if (turn && turn.urls) servers.push({ urls: turn.urls, username: turn.username, credential: turn.credential });
  return servers;
}

export type RelaySignal =
  | { t: 'hello' }
  | { t: 'offer'; sdp: string }
  | { t: 'answer'; sdp: string }
  | { t: 'ice'; candidate: RTCIceCandidateInit | null };

export function parseSignal(raw: unknown): RelaySignal | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  if (o.t === 'hello') return { t: 'hello' };
  if (o.t === 'offer' || o.t === 'answer') {
    if (typeof o.sdp !== 'string' || o.sdp.length > MAX_SDP_CHARS) return null;
    return o.t === 'offer' ? { t: 'offer', sdp: o.sdp } : { t: 'answer', sdp: o.sdp };
  }
  if (o.t === 'ice') {
    if (o.candidate === null) return { t: 'ice', candidate: null };
    if (typeof o.candidate !== 'object' || o.candidate === null) return null;
    return { t: 'ice', candidate: o.candidate as RTCIceCandidateInit };
  }
  return null;
}

export interface SignalTransport {
  send(to: string, data: RelaySignal): void;
  onMessage(cb: (from: string, data: unknown) => void): () => void;
}

export interface PeerOptions {
  iceServers?: RTCIceServer[];
  createPc?: (config: RTCConfiguration) => RTCPeerConnection;
}

export interface HostOptions extends PeerOptions {
  server?: RangeServerOptions;
  onStats?: (guestId: string, stats: UploadStats) => void;
  allow?: (from: string) => boolean;
  maxUploadMbps?: number;
  answerTimeoutMs?: number;
  mesh?: MeshHostState;
  onCaps?: (guestId: string, mask: number) => void;
}

const ANSWER_TIMEOUT_MS = 15_000;
const MAX_PENDING_ICE = 32;

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
  reject: (err: Error) => void;
}

function deferred(): Deferred {
  let resolve: () => void = () => undefined;
  let reject: (err: Error) => void = () => undefined;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  promise.catch(() => undefined);
  return { promise, resolve, reject };
}

function makePc(opts: PeerOptions): RTCPeerConnection {
  const config: RTCConfiguration = { iceServers: opts.iceServers ?? buildIceServers() };
  return opts.createPc ? opts.createPc(config) : new RTCPeerConnection(config);
}

interface HostLink {
  pc: RTCPeerConnection;
  channel: ChannelLike;
  server: RangeServer;
  remote: Deferred;
  answerTimer: ReturnType<typeof setTimeout> | null;
  pendingIce: number;
}

export class RelayHost {
  private readonly links = new Map<string, HostLink>();
  private readonly unsubscribe: () => void;
  private readonly budget: UploadBudget;
  private subs: readonly Uint8Array[] | null = null;

  constructor(
    private readonly source: RangeSource,
    private readonly signaling: SignalTransport,
    private readonly opts: HostOptions = {},
  ) {
    this.budget = new UploadBudget(mbpsToBytesPerSec(opts.maxUploadMbps ?? DEFAULT_UPLOAD_MBPS));
    this.unsubscribe = signaling.onMessage((from, raw) => {
      void this.onSignal(from, raw);
    });
  }

  get guests(): string[] {
    return [...this.links.keys()];
  }

  drop(guestId: string): void {
    const link = this.links.get(guestId);
    if (!link) return;
    this.links.delete(guestId);
    if (link.answerTimer !== null) clearTimeout(link.answerTimer);
    link.answerTimer = null;
    link.remote.reject(new RelayError('unavailable'));
    link.server.close();
    link.pc.close();
    this.opts.mesh?.detach(guestId);
  }

  close(): void {
    this.unsubscribe();
    for (const id of [...this.links.keys()]) this.drop(id);
  }

  setSubtitles(frames: readonly Uint8Array[]): void {
    this.subs = frames;
    for (const link of this.links.values()) this.sendSubs(link.channel);
  }

  private sendSubs(channel: ChannelLike): void {
    const frames = this.subs;
    if (!frames || channel.readyState !== 'open') return;
    try {
      for (const frame of frames) channel.send(frame);
    } catch {
    }
  }

  private async onSignal(from: string, raw: unknown): Promise<void> {
    if (this.opts.allow?.(from) !== true) return;
    const s = parseSignal(raw);
    if (!s) return;
    if (s.t === 'hello') {
      await this.offer(from);
      return;
    }
    const link = this.links.get(from);
    if (!link) return;
    if (s.t === 'answer') {
      try {
        await link.pc.setRemoteDescription({ type: 'answer', sdp: s.sdp });
        link.remote.resolve();
        if (link.answerTimer !== null) clearTimeout(link.answerTimer);
        link.answerTimer = null;
      } catch {
        this.drop(from);
      }
      return;
    }
    if (s.t === 'ice' && s.candidate) {
      if (link.pendingIce >= MAX_PENDING_ICE) return;
      link.pendingIce += 1;
      try {
        await link.remote.promise;
        await link.pc.addIceCandidate(s.candidate).catch(() => undefined);
      } catch {
      } finally {
        link.pendingIce -= 1;
      }
    }
  }

  private dropServer(guestId: string, server: RangeServer): void {
    if (this.links.get(guestId)?.server === server) this.drop(guestId);
  }

  private async offer(guestId: string): Promise<void> {
    this.drop(guestId);
    const pc = makePc(this.opts);
    const channel = pc.createDataChannel(RELAY_CHANNEL_LABEL, { ordered: true }) as unknown as ChannelLike;
    channel.binaryType = 'arraybuffer';
    channel.addEventListener('open', () => this.sendSubs(channel));
    const server: RangeServer = new RangeServer(this.source, channel, {
      ...this.opts.server,
      budget: this.budget,
      onOther: this.opts.mesh?.attach(guestId, channel, () => this.source.size()),
      onCaps: (mask) => this.opts.onCaps?.(guestId, mask),
      onIdle: () => this.dropServer(guestId, server),
      onAbuse: () => this.dropServer(guestId, server),
      onStats: (stats) => this.opts.onStats?.(guestId, stats),
    });
    const link: HostLink = { pc, channel, server, remote: deferred(), answerTimer: null, pendingIce: 0 };
    this.links.set(guestId, link);
    link.answerTimer = setTimeout(() => {
      link.answerTimer = null;
      if (this.links.get(guestId) === link) this.drop(guestId);
    }, this.opts.answerTimeoutMs ?? ANSWER_TIMEOUT_MS);
    pc.onicecandidate = (ev) => {
      if (ev.candidate && this.links.get(guestId) === link) this.signaling.send(guestId, { t: 'ice', candidate: ev.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      if ((pc.connectionState === 'failed' || pc.connectionState === 'closed') && this.links.get(guestId) === link) this.drop(guestId);
    };
    try {
      const offer = await pc.createOffer();
      if (this.links.get(guestId) !== link) return;
      this.signaling.send(guestId, { t: 'offer', sdp: offer.sdp ?? '' });
      await pc.setLocalDescription(offer);
    } catch {
      this.drop(guestId);
    }
  }
}

export class RelayGuest {
  private pc: RTCPeerConnection | null = null;
  private remote: Deferred | null = null;
  private unsubscribe: (() => void) | null = null;
  private offerSeen = false;

  constructor(
    private readonly hostId: string,
    private readonly signaling: SignalTransport,
    private readonly opts: PeerOptions = {},
  ) {}

  get offered(): boolean {
    return this.offerSeen;
  }

  connect(timeoutMs = CONNECT_TIMEOUT_MS): Promise<ChannelLike> {
    this.close();
    this.offerSeen = false;
    return new Promise<ChannelLike>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => finish(new RelayError('timeout')), timeoutMs);
      const finish = (err: RelayError | null, channel?: ChannelLike): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.unsubscribe?.();
        this.unsubscribe = null;
        if (err || !channel) {
          this.close();
          reject(err ?? new RelayError('unavailable'));
        } else {
          resolve(channel);
        }
      };
      this.unsubscribe = this.signaling.onMessage((from, raw) => {
        if (from === this.hostId && !settled) void this.onSignal(raw, finish);
      });
      this.signaling.send(this.hostId, { t: 'hello' });
    });
  }

  close(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    const pc = this.pc;
    this.pc = null;
    this.remote = null;
    pc?.close();
  }

  private async onSignal(raw: unknown, finish: (err: RelayError | null, channel?: ChannelLike) => void): Promise<void> {
    const s = parseSignal(raw);
    if (!s) return;
    if (s.t === 'offer') {
      this.offerSeen = true;
      const pc = makePc(this.opts);
      const remote = deferred();
      this.pc = pc;
      this.remote = remote;
      pc.ondatachannel = (ev) => {
        if (ev.channel.label !== RELAY_CHANNEL_LABEL) return;
        const dc = ev.channel;
        dc.binaryType = 'arraybuffer';
        const ready = (): void => finish(null, dc as unknown as ChannelLike);
        if (dc.readyState === 'open') ready();
        else dc.onopen = ready;
      };
      pc.onicecandidate = (ev) => {
        if (ev.candidate) this.signaling.send(this.hostId, { t: 'ice', candidate: ev.candidate.toJSON() });
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') finish(new RelayError('unavailable'));
      };
      try {
        await pc.setRemoteDescription({ type: 'offer', sdp: s.sdp });
        remote.resolve();
        const answer = await pc.createAnswer();
        this.signaling.send(this.hostId, { t: 'answer', sdp: answer.sdp ?? '' });
        await pc.setLocalDescription(answer);
      } catch {
        finish(new RelayError('unavailable'));
      }
      return;
    }
    if (s.t === 'ice' && s.candidate && this.pc && this.remote) {
      const pc = this.pc;
      await this.remote.promise;
      await pc.addIceCandidate(s.candidate).catch(() => undefined);
    }
  }
}
