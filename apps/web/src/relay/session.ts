import { PartyClient, type ClientStatus, type PartyWait, type SocketLike } from '../party/client';
import type { PartyParticipant } from '../data/socialApi';
import { directLinkText, endReasonText, hostLostText, hostNotSharingText, leftText, refusedText, relayErrorText, waitingHostText } from '../party/join';
import { RangeClient } from './guest';
import { MeshGuest, type MeshGuestOptions } from './mesh/guest';
import { MeshHostState } from './mesh/hostState';
import { RtcConnector, meshTransport, type PeerConnector } from './mesh/rtc';
import { RelayGuest, RelayHost, buildIceServers, type PeerOptions, type RelaySignal, type SignalTransport } from './peer';
import { relayTurn } from './turnConfig';
import type { RangeSource, UploadStats } from './host';
import { RelayError, SubsAssembler, capsMask, decodeFrame, encodeCaps, encodeMeshReq, encodeSubs, toBytes, type ChannelLike, type DecodeCap } from './protocol';
import { encodePartySubtitles, parsePartySubtitles, type PartySubtitleTrack } from '../party/subtitles';
import { detectDecodeCaps } from './player/detect';
import type { PlaybackPlan, PlayerCallbacks, PlayerState, PlayerStats, RangeReader, RoomState } from './player/types';

const RETRY_HOST_MS = 4000;
const CONNECT_MS = 10_000;
const ECHO_WAIT_MS = 1500;
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30_000;
export const HOLD_PROBE_MS = RECONNECT_MAX_MS;

export function partySignal(client: Pick<PartyClient, 'sendRtc' | 'on'>): SignalTransport {
  return {
    send(to: string, data: RelaySignal): void {
      client.sendRtc(to, data);
    },
    onMessage(cb: (from: string, data: unknown) => void): () => void {
      return client.on('rtc', (m) => cb(m.from, m.data));
    },
  };
}

export interface RelayStats {
  guests: number;
  links: number;
  bytesSent: number;
  rateBps: number;
}

export interface HostRelayOptions {
  client: Pick<PartyClient, 'sendRtc' | 'on' | 'participants'>;
  source: RangeSource;
  createPc?: PeerOptions['createPc'];
  maxUploadMbps?: number;
  mesh?: boolean;
}

export class HostRelaySession {
  private readonly host: RelayHost;
  private readonly mesh: MeshHostState | null;
  private readonly uploads = new Map<string, UploadStats>();
  private readonly unsubscribe: () => void;
  private guestIds = new Set<string>();
  private readonly caps = new Map<string, number>();
  private closed = false;

  constructor(opts: HostRelayOptions) {
    this.mesh = opts.mesh === false ? null : new MeshHostState();
    this.host = new RelayHost(this.mesh ? this.mesh.wrap(opts.source) : opts.source, partySignal(opts.client), {
      iceServers: buildIceServers(relayTurn),
      createPc: opts.createPc,
      mesh: this.mesh ?? undefined,
      allow: (from) => this.guestIds.has(from),
      maxUploadMbps: opts.maxUploadMbps,
      onStats: (guestId, stats) => {
        this.uploads.set(guestId, stats);
      },
      onCaps: (guestId, mask) => {
        if (this.guestIds.has(guestId)) this.caps.set(guestId, mask);
      },
    });
    const offParticipants = opts.client.on('participants', (list) => this.onParticipants(list));
    const offEnd = opts.client.on('end', () => this.onEnd());
    this.unsubscribe = () => {
      offParticipants();
      offEnd();
    };
    this.onParticipants(opts.client.participants);
  }

  private onParticipants(list: readonly PartyParticipant[]): void {
    if (this.closed) return;
    const ids = new Set<string>();
    for (const p of list) if (p.guest && p.peerId) ids.add(p.peerId);
    this.guestIds = ids;
    for (const id of this.host.guests) if (!ids.has(id)) this.host.drop(id);
    for (const id of [...this.caps.keys()]) if (!ids.has(id)) this.caps.delete(id);
  }

  guestCaps(): ReadonlyMap<string, number> {
    return new Map(this.caps);
  }

  setSubtitles(tracks: readonly PartySubtitleTrack[]): void {
    if (this.closed) return;
    this.host.setSubtitles(encodeSubs(encodePartySubtitles(tracks)));
  }

  private onEnd(): void {
    this.guestIds = new Set();
    this.caps.clear();
    for (const id of this.host.guests) this.host.drop(id);
  }

  stats(): RelayStats {
    const live = this.host.guests;
    let rateBps = 0;
    let bytesSent = 0;
    for (const s of this.uploads.values()) bytesSent += s.bytesSent;
    for (const id of live) rateBps += this.uploads.get(id)?.rateBps ?? 0;
    return { guests: this.guestIds.size, links: live.length, bytesSent, rateBps };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.unsubscribe();
    this.host.close();
  }
}

export function meshPeerOrder(participants: readonly PartyParticipant[], self: string): string[] {
  const when = (p: PartyParticipant): number => {
    const raw = p.joinedAt as unknown;
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Date.parse(raw) : 0;
    return Number.isFinite(n) ? n : 0;
  };
  return participants
    .filter((p) => p.guest && p.peerId && p.peerId !== self)
    .sort((a, b) => when(a) - when(b) || (a.peerId ?? '').localeCompare(b.peerId ?? ''))
    .map((p) => p.peerId as string);
}


export type GuestPhase =
  | 'joining'
  | 'waiting-host'
  | 'connecting-host'
  | 'loading'
  | 'ready'
  | 'unsupported'
  | 'host-lost'
  | 'refused'
  | 'ended'
  | 'left';

export interface GuestRelayView {
  phase: GuestPhase;
  message: string;
  rateBps: number;
  bytesReceived: number;
  meshPeers: number;
  bytesFromPeers: number;
  bytesServed: number;
  playing: boolean;
  position: number;
  duration: number;
  note: string;
}

export interface GuestPlayerLike {
  load(reader: RangeReader, canvas: HTMLCanvasElement): Promise<PlaybackPlan>;
  play(): void;
  pause(): void;
  seek(t: number): void;
  applyRoomState(room: RoomState, nowMs?: number): void;
  getState(): PlayerState;
  getStats?(): PlayerStats;
  destroy(): void;
}

export interface GuestRelayDeps {
  connect: () => Promise<SocketLike>;
  createPlayer: (callbacks: PlayerCallbacks) => GuestPlayerLike;
  canvas: HTMLCanvasElement;
  peer?: PeerOptions;
  mesh?: false | Partial<Pick<MeshGuestOptions, 'cacheBytes' | 'maxPeers' | 'peerTimeoutMs' | 'peerDeadlineMs' | 'locateTimeoutMs' | 'haveEveryMs' | 'pendingWaitMs' | 'pendingWaits'>>;
  meshConnector?: (self: string, allow: (peerId: string) => boolean) => PeerConnector;
  decodeCaps?: () => Promise<DecodeCap[]>;
  maxRefusals?: number;
  connectTimeoutMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}

function notifyEach<T>(listeners: ReadonlySet<(value: T) => void>, value: T): void {
  listeners.forEach((cb) => {
    try {
      cb(value);
    } catch {
    }
  });
}

const EMPTY_VIEW: GuestRelayView = { phase: 'joining', message: '', rateBps: 0, bytesReceived: 0, meshPeers: 0, bytesFromPeers: 0, bytesServed: 0, playing: false, position: 0, duration: 0, note: '' };

export class GuestRelaySession {
  private client: PartyClient | null = null;
  private player: GuestPlayerLike | null = null;
  private relay: RelayGuest | null = null;
  private range: RangeClient | null = null;
  private mesh: MeshGuest | null = null;
  private hostId: string | null = null;
  private roomSeen = false;
  private welcomed = false;
  private refusals = 0;
  private silentAttempts = 0;
  private seq = 0;
  private stopped = false;
  private view: GuestRelayView = EMPTY_VIEW;
  private retryTimer: unknown = null;
  private pendingRev = -1;
  private pendingUntil = 0;
  private capsP: Promise<number | null> | null = null;
  private reconnects = 0;
  private heldChannel: ChannelLike | null = null;
  private heldId: string | null = null;
  private probeTimer: unknown = null;
  private probeReq = 0;
  private readonly subsListeners = new Set<(tracks: PartySubtitleTrack[]) => void>();
  private readonly waitListeners = new Set<(wait: PartyWait | null) => void>();
  private readonly welcomeListeners = new Set<(value: void) => void>();

  constructor(private readonly deps: GuestRelayDeps) {}

  onSubtitles(cb: (tracks: PartySubtitleTrack[]) => void): () => void {
    this.subsListeners.add(cb);
    return () => {
      this.subsListeners.delete(cb);
    };
  }

  onWait(cb: (wait: PartyWait | null) => void): () => void {
    this.waitListeners.add(cb);
    return () => {
      this.waitListeners.delete(cb);
    };
  }

  onWelcome(cb: () => void): () => void {
    this.welcomeListeners.add(cb);
    return () => {
      this.welcomeListeners.delete(cb);
    };
  }

  sendBuffering(ready: boolean, ahead: number): boolean {
    return this.client?.sendBuffering(ready, ahead) ?? false;
  }

  chatPort(): Pick<PartyClient, 'chat' | 'on' | 'sendChat' | 'sendReact'> | null {
    return this.client;
  }

  private emitSubtitles(tracks: PartySubtitleTrack[]): void {
    this.subsListeners.forEach((cb) => {
      try {
        cb(tracks);
      } catch {
      }
    });
  }

  private listenSubtitles(channel: ChannelLike): void {
    const assembler = new SubsAssembler();
    channel.addEventListener('message', (ev: { data?: unknown }) => {
      const bytes = toBytes(ev.data);
      const frame = bytes ? decodeFrame(bytes) : null;
      if (!frame || frame.t !== 'subs') return;
      const message = assembler.push(frame);
      const tracks = message ? parsePartySubtitles(message) : null;
      if (tracks) this.emitSubtitles(tracks);
    });
  }

  start(): void {
    if (this.client || this.stopped) return;
    const client = new PartyClient({
      connect: () => this.deps.connect(),
      now: this.deps.now,
      setTimer: this.deps.setTimer,
      clearTimer: this.deps.clearTimer,
    });
    this.client = client;
    const probe = this.deps.decodeCaps ?? (() => detectDecodeCaps());
    this.capsP = probe().then(capsMask, () => null);
    client.on('status', (st) => this.onStatus(st));
    client.on('welcome', () => {
      this.welcomed = true;
      this.refusals = 0;
      this.onRoom();
      notifyEach(this.welcomeListeners, undefined);
    });
    client.on('wait', (wait) => notifyEach(this.waitListeners, wait));
    client.on('participants', () => this.onRoom());
    client.on('host', () => this.onRoom());
    client.on('state', () => this.syncRoom());
    client.on('media', () => this.fail('ended', 'Le salon a changé de titre : demande un nouveau lien à l’hôte.'));
    client.on('end', (reason) => this.fail('ended', endReasonText(reason)));
    client.start();
  }

  tick(): GuestRelayView {
    const st = this.player?.getState();
    const dl = this.range?.stats();
    const ms = this.mesh?.stats();
    this.view = {
      ...this.view,
      meshPeers: ms?.peers ?? 0,
      bytesFromPeers: ms?.bytesFromPeers ?? 0,
      bytesServed: ms?.bytesServed ?? 0,
      playing: st?.playing ?? false,
      position: st?.position ?? 0,
      duration: st?.duration ?? 0,
      rateBps: dl?.rateBps ?? 0,
      bytesReceived: dl?.bytesReceived ?? this.view.bytesReceived,
    };
    if (this.view.phase === 'ready') this.syncRoom();
    return this.view;
  }

  play(): void {
    if (this.view.phase === 'ready') this.player?.play();
  }

  pause(): void {
    if (this.view.phase === 'ready') this.player?.pause();
  }

  seekBy(delta: number): void {
    if (this.view.phase !== 'ready' || !this.player) return;
    this.player.seek(Math.max(0, this.player.getState().position + delta));
  }

  retry(): void {
    if (this.stopped || !this.client || this.hostId === null) return;
    this.cancelRetry();
    void this.openMedia(this.hostId);
  }

  destroy(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.cancelRetry();
    this.teardownMedia();
    const c = this.client;
    this.client = null;
    c?.close();
  }

  leave(): void {
    if (this.stopped) return;
    this.destroy();
    this.setView('left', leftText());
  }

  debugCounts(): { videoFrames: number; audioData: number; bytesFromHost: number; bytesFromPeers: number } {
    const st = this.player?.getStats?.();
    return {
      videoFrames: st?.decodedFrames ?? 0,
      audioData: st?.audioChunks ?? 0,
      bytesFromHost: this.view.bytesReceived,
      bytesFromPeers: this.view.bytesFromPeers,
    };
  }

  private scheduleReconnect(): void {
    this.cancelRetry();
    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** this.reconnects);
    this.reconnects += 1;
    const set = this.deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    this.retryTimer = set(() => {
      this.retryTimer = null;
      if (this.view.phase === 'host-lost' || this.view.phase === 'unsupported') this.retry();
    }, delay);
  }

  private scheduleRetry(): void {
    this.cancelRetry();
    const set = this.deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    this.retryTimer = set(() => {
      this.retryTimer = null;
      if (this.view.phase === 'waiting-host') this.retry();
    }, RETRY_HOST_MS);
  }

  private cancelRetry(): void {
    if (this.retryTimer === null) return;
    const clear = this.deps.clearTimer ?? ((id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>));
    clear(this.retryTimer);
    this.retryTimer = null;
  }

  private onStatus(st: ClientStatus): void {
    if (this.stopped || this.welcomed || st !== 'reconnecting') return;
    this.refusals += 1;
    if (this.refusals >= (this.deps.maxRefusals ?? 3)) this.fail('refused', refusedText());
  }

  private onRoom(): void {
    const c = this.client;
    if (!c || this.stopped || !c.you) return;
    this.mesh?.refresh();
    const peer = c.participants.find((p) => p.host && p.peerId)?.peerId ?? null;
    if (this.roomSeen && peer === this.hostId) return;
    this.roomSeen = true;
    this.hostId = peer;
    this.silentAttempts = 0;
    this.cancelRetry();
    this.teardownMedia();
    if (peer === null) this.setView('waiting-host', waitingHostText());
    else void this.openMedia(peer);
  }

  private syncRoom(): void {
    const c = this.client;
    const p = this.player;
    if (!c || !p || !c.state || this.view.phase !== 'ready') return;
    const st = c.state;
    if (Date.now() < this.pendingUntil && (st.rev ?? 0) <= this.pendingRev) return;
    this.pendingUntil = 0;
    p.applyRoomState({ playing: st.playing, position: st.pos, at: st.at }, c.serverNow());
  }

  private sendLocal(action: 'play' | 'pause' | 'seek', pos: number): void {
    const c = this.client;
    if (!c) return;
    c.control(action, pos);
    this.pendingRev = c.state?.rev ?? 0;
    this.pendingUntil = Date.now() + ECHO_WAIT_MS;
  }

  private async openMedia(peer: string): Promise<void> {
    const client = this.client;
    if (!client) return;
    this.teardownMedia();
    const seq = this.seq;
    this.setView('connecting-host', '');
    const relay = new RelayGuest(peer, partySignal(client), this.deps.peer);
    this.relay = relay;
    try {
      const channel: ChannelLike = await relay.connect(this.deps.connectTimeoutMs ?? CONNECT_MS);
      if (!this.isCurrent(seq)) return;
      this.silentAttempts = 0;
      this.listenSubtitles(channel);
      channel.addEventListener('close', () => this.onChannelClosed(seq));
      const mask = await (this.capsP ?? Promise.resolve(null));
      if (!this.isCurrent(seq)) return;
      if (mask !== null) {
        try {
          channel.send(encodeCaps(mask));
        } catch {
        }
      }
      const range = new RangeClient(channel, {
        onStats: (s) => {
          this.view = { ...this.view, bytesReceived: s.bytesReceived, rateBps: s.rateBps };
        },
      });
      this.range = range;
      const reader = await this.openMesh(client, channel, range, seq);
      if (!this.isCurrent(seq)) return;
      const fileId = this.mesh?.id ?? null;
      const player = this.deps.createPlayer(this.callbacks());
      this.player = player;
      this.setView('loading', '');
      const plan = await player.load(reader, this.deps.canvas);
      if (!this.isCurrent(seq)) return;
      if (plan.kind === 'unsupported') {
        this.hold(channel, fileId, plan.message);
        return;
      }
      this.setView('ready', '');
      this.reconnects = 0;
      this.view = { ...this.view, note: plan.note ?? '' };
      this.syncRoom();
    } catch (err) {
      if (!this.isCurrent(seq)) return;
      this.teardownMedia();
      if (err instanceof RelayError && err.code === 'timeout') {
        this.setView('waiting-host', this.timeoutText(relay.offered));
        this.scheduleRetry();
        return;
      }
      this.setView('host-lost', err instanceof RelayError ? relayErrorText(err.code) : relayErrorText('unknown'));
      this.scheduleReconnect();
    }
  }

  private timeoutText(offered: boolean): string {
    if (offered) {
      this.silentAttempts = 0;
      return directLinkText();
    }
    this.silentAttempts += 1;
    return this.silentAttempts >= 2 ? hostNotSharingText() : waitingHostText();
  }

  private otherGuests(client: PartyClient, self: string): string[] {
    return meshPeerOrder(client.participants, self);
  }

  private async openMesh(client: PartyClient, channel: ChannelLike, range: RangeClient, seq: number): Promise<RangeReader> {
    const self = client.you?.peerId;
    if (this.deps.mesh === false || !self) return range;
    let mesh: MeshGuest | null = null;
    const allow = (id: string): boolean => this.isCurrent(seq) && this.otherGuests(client, self).includes(id) && (mesh?.admits(id) ?? false);
    const connector = this.deps.meshConnector
      ? this.deps.meshConnector(self, allow)
      : new RtcConnector(meshTransport(partySignal(client)), self, { ...this.deps.peer, allow });
    mesh = await MeshGuest.negotiate({
      ...this.deps.mesh,
      hostChannel: channel,
      host: range,
      connector,
      guests: () => this.otherGuests(client, self),
    });
    if (!mesh || !this.isCurrent(seq)) {
      mesh?.close();
      connector.close();
      return range;
    }
    this.mesh = mesh;
    mesh.refresh();
    return mesh.reader();
  }

  private onChannelClosed(seq: number): void {
    if (!this.isCurrent(seq)) return;
    this.teardownMedia();
    this.emitSubtitles([]);
    this.setView('host-lost', hostLostText());
    this.scheduleReconnect();
  }

  private callbacks(): PlayerCallbacks {
    return {
      onUserPlay: (pos) => this.sendLocal('play', pos),
      onUserPause: (pos) => this.sendLocal('pause', pos),
      onUserSeek: (pos) => this.sendLocal('seek', pos),
      onError: (err) => {
        this.view = { ...this.view, message: err instanceof RelayError ? relayErrorText(err.code) : relayErrorText('unknown') };
      },
    };
  }

  private isCurrent(seq: number): boolean {
    return !this.stopped && this.seq === seq;
  }

  private teardownMedia(): void {
    this.seq += 1;
    this.stopHold();
    this.relay?.close();
    this.relay = null;
    this.releasePlayback();
  }

  private releasePlayback(): void {
    this.mesh?.close();
    this.mesh = null;
    this.range?.close();
    this.range = null;
    this.player?.destroy();
    this.player = null;
    this.view = { ...this.view, rateBps: 0, meshPeers: 0, playing: false, position: 0, duration: 0, note: '' };
  }

  private hold(channel: ChannelLike, fileId: string | null, message: string): void {
    this.releasePlayback();
    this.setView('unsupported', message);
    this.heldChannel = channel;
    this.heldId = fileId;
    channel.addEventListener('message', this.onHeldMessage);
    this.scheduleProbe();
  }

  private stopHold(): void {
    if (this.probeTimer !== null) {
      const clear = this.deps.clearTimer ?? ((id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>));
      clear(this.probeTimer);
      this.probeTimer = null;
    }
    this.heldChannel?.removeEventListener('message', this.onHeldMessage);
    this.heldChannel = null;
    this.heldId = null;
  }

  private scheduleProbe(): void {
    const set = this.deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    this.probeTimer = set(() => {
      this.probeTimer = null;
      const channel = this.heldChannel;
      if (!channel || this.view.phase !== 'unsupported') return;
      this.probeReq = (this.probeReq + 1) >>> 0;
      try {
        channel.send(encodeMeshReq(this.probeReq));
      } catch {
      }
      this.scheduleProbe();
    }, HOLD_PROBE_MS);
  }

  private readonly onHeldMessage = (ev: { data?: unknown }): void => {
    const bytes = toBytes(ev.data);
    const frame = bytes ? decodeFrame(bytes) : null;
    if (frame?.t === 'mesh') this.onHeldFileId(frame.fileId);
  };

  private onHeldFileId(fileId: string): void {
    if (this.view.phase !== 'unsupported') return;
    if (this.heldId === null) {
      this.heldId = fileId;
      return;
    }
    if (fileId === this.heldId) return;
    this.heldId = fileId;
    this.scheduleReconnect();
  }

  private setView(phase: GuestPhase, message: string): void {
    this.view = { ...this.view, phase, message, note: '' };
  }

  private fail(phase: 'refused' | 'ended', message: string): void {
    if (this.stopped) return;
    this.stopped = true;
    this.cancelRetry();
    this.teardownMedia();
    const c = this.client;
    this.client = null;
    c?.close();
    this.setView(phase, message);
  }
}
