import { auth, isKidProfile } from '../data/auth';
import { launchSlot } from './launchSlot';
import { requireBase } from '../data/config';
import { getLangPrefs } from '../data/langPrefs';
import { getSession } from '../data/session';
import {
  createParty, createPartyInviteLink, endParty, joinParty, type CreatePartyMedia, type Fingerprint, type JoinTicket, type PartyMedia, type PartyRoom, type PartyVisibility,
} from '../data/socialApi';
import { UserApiError } from '../data/userApi';
import { userStore } from '../data/userStore';
import { PartyClient, type SocketLike } from './client';
import { PartyController, type PlayerLike } from './controller';
import {
  audioKnown, chooseCompatibleSource, compatWarning, fileCodecsOf, guestStatuses, isCompatibleSource, isStreamable, verdictOf, type FileCodecs, type GuestVerdict, type SourceLike,
} from './compat';
import { codecCacheKey, getCodecs, probeSource, probeUrl, putCodecs } from './headerCodecs';
import { pickByFingerprint, sameFingerprint, shareableFingerprintOf, type FingerprintSource } from './fingerprint';
import { partyErrorText } from './protocol';
import { expectedPosition } from './sync';
import type { RangeSource } from '../relay/host';
import { RelayError } from '../relay/protocol';
import { HostRelaySession, type RelayStats } from '../relay/session';
import { urlRangeSource } from '../relay/sources';
import { buildPartySubtitles, type LoadedSubtitle } from './subtitles';
import { partyCreateErrorText } from './createError';
import { sourceLabel, sourceLangCode } from './sourceChoice';
import type { SourceView } from '../sources/info';
import type { LoadedSources } from '../sources/load';
import { openSocket } from '../data/network';

export interface SessionAdapter {
  req: { type: 'movie' | 'tv'; id: string; name: string; season?: number | null; episode?: number | null; key: string };
  cur: { season?: number | null; episode?: number | null };
  view: (FingerprintSource & { index?: number }) | null;
  poster: string;
  engine: EngineLike | null;
  ready: boolean;
  relayUrl?: () => string | null;
  sources?: () => readonly SourceLike[];
  switching?: boolean;
  resolveUrl?: (view: SourceLike, signal: AbortSignal) => Promise<string | null>;
  subtitle?: () => LoadedSubtitle | null;
}

export type SwitchResult = { status: 'switched'; audioUnverified: boolean } | { status: 'none' };

interface EngineLike {
  kind: string;
  state(): { time: number; duration: number; paused: boolean; buffering?: boolean; rate?: number; suspended?: boolean };
  play(): void;
  pause(): void;
  seek(t: number): void;
  setRate(r: number): void;
}

export interface LaunchOptions {
  resume: 'none';
  prefer: (views: readonly FingerprintSource[]) => FingerprintSource | null;
  partyLang?: string | null;
  partyFingerprint?: Fingerprint | null;
  hostLabel?: string | null;
  chosen?: SourceView | null;
  chosenLoaded?: LoadedSources | null;
}

export interface LaunchChoice {
  view: SourceView;
  loaded: LoadedSources;
}

export type LaunchFn = (request: { type: 'movie' | 'tv'; id: string; name: string; season: number | null; episode: number | null; key: string }, opts: LaunchOptions) => Promise<unknown>;

export const canBrowsePublicParties = (isKid: boolean): boolean => !isKid;
export const partyVisibilityChoices = (isKid: boolean): PartyVisibility[] => (isKid ? ['private'] : ['private', 'public']);
export const canJoinRoom = (room: Pick<PartyRoom, 'visibility'>, isKid: boolean): boolean => !(isKid && room.visibility === 'public');

export function requestOfRoom(room: PartyRoom, media: PartyMedia = room.media): { type: 'movie' | 'tv'; id: string; name: string; season: number | null; episode: number | null; key: string } | null {
  if (media.tmdbId == null) return null;
  const type = media.type === 'series' ? 'tv' : 'movie';
  return { type, id: String(media.tmdbId), name: room.title, season: type === 'tv' ? media.season ?? 1 : null, episode: type === 'tv' ? media.episode ?? 1 : null, key: type + ':' + media.tmdbId };
}

export function roomBodyOf(a: SessionAdapter, visibility: PartyVisibility, profileId: string, language: string) {
  const type = a.req.type === 'tv' ? 'series' : 'movie';
  const media: CreatePartyMedia = { type, tmdbId: Number(a.req.id), ...(type === 'series' ? { season: a.cur.season ?? a.req.season ?? 1, episode: a.cur.episode ?? a.req.episode ?? 1 } : {}) };
  const fp = shareableFingerprintOf(a.view);
  return {
    profileId, visibility, title: a.req.name, poster: a.poster || null, language, media, ...(fp ? { fingerprint: fp } : {}),
  };
}

export function lobbyBodyOf(req: { type: 'movie' | 'tv'; id: string; name: string; season?: number | null; episode?: number | null }, poster: string | null, visibility: PartyVisibility, profileId: string, language: string) {
  const type = req.type === 'tv' ? 'series' : 'movie';
  const media: CreatePartyMedia = { type, tmdbId: Number(req.id), ...(type === 'series' ? { season: req.season ?? 1, episode: req.episode ?? 1 } : {}) };
  return { profileId, visibility, title: req.name, poster, language, media };
}

function creationLangOf(): string {
  const audio = getLangPrefs().audio;
  return audio === 'original' ? 'vo' : audio;
}

export function playerOf(a: SessionAdapter | null): PlayerLike | null {
  const e = a?.engine;
  if (!a || !e) return null;
  return {
    ready: () => a.ready && (e.kind === 'html' || !!(e as EngineLike & { loaded?: boolean }).loaded),
    suspended: () => (e.kind === 'native' ? !!e.state().suspended : e.kind === 'html' && typeof document !== 'undefined' && document.hidden),
    time: () => e.state().time || 0,
    duration: () => e.state().duration || 0,
    paused: () => !!e.state().paused,
    buffering: () => !!e.state().buffering,
    rate: () => e.state().rate || 1,
    play: () => { e.play(); },
    pause: () => { e.pause(); },
    seek: (t) => { e.seek(t); },
    setRate: (r) => { e.setRate(r); },
    canRate: e.kind !== 'native',
  };
}

type Listener = () => void;

export const socketUrl = (base: string, wsPath: string): string => base.replace(/\/+$/, '').replace(/^http/i, 'ws') + wsPath;

const LAUNCH_HOLD_MAX_MS = 45_000;

class PartyBridge {
  client: PartyClient | null = null;
  controller: PartyController | null = null;
  room: PartyRoom | null = null;
  profileId = '';
  pending: { visibility: PartyVisibility } | null = null;
  endReason = '';
  get launcher(): LaunchFn | null { return launchSlot.fn; }
  set launcher(fn: LaunchFn | null) { launchSlot.fn = fn; }
  onCreated: ((room: PartyRoom) => void) | null = null;
  pendingInvites: string[] = [];
  onInvites: ((room: PartyRoom, pids: string[]) => void) | null = null;
  onCreateError: ((err: unknown, retry: () => void, cancel: () => void) => void) | null = null;
  adapter: (() => SessionAdapter | null) | null = null;
  switcher: ((view: SourceLike, allow: (view: SourceLike) => boolean) => boolean) | null = null;
  private listeners = new Set<Listener>();
  private announced = '';
  private relay: HostRelaySession | null = null;
  private relayKey = '';
  private refusedRelay = false;
  private header: { relay: string; codecs: FileCodecs } | null = null;
  private lastAdapter: SessionAdapter | null = null;

  onChange(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  private emit(): void {
    this.listeners.forEach((f) => { try { f(); } catch {} });
  }

  isActive(): boolean { return this.client !== null && this.client.status !== 'closed'; }
  isHost(): boolean { return !!this.client?.isHost; }
  guestLocked(): boolean { return this.isActive() && !this.isHost(); }

  available(): boolean {
    return auth.status === 'ready' && auth.profile !== null && getSession() !== null;
  }

  async create(a: SessionAdapter, visibility: PartyVisibility): Promise<PartyRoom> {
    const kid = isKidProfile();
    const vis = kid ? 'private' : visibility;
    const profileId = userStore.currentProfile().id;
    const body = roomBodyOf(a, vis, profileId, creationLangOf());
    const { room } = await createParty(body);
    await this.connect(room.id, profileId);
    this.controller?.arm();
    return room;
  }

  async createLobby(req: { type: 'movie' | 'tv'; id: string; name: string; season?: number | null; episode?: number | null }, poster: string | null, visibility: PartyVisibility): Promise<PartyRoom> {
    const kid = isKidProfile();
    const profileId = userStore.currentProfile().id;
    const lang = creationLangOf();
    const { room } = await createParty(lobbyBodyOf(req, poster, kid ? 'private' : visibility, profileId, lang));
    await this.connect(room.id, profileId);
    return room;
  }

  position(): number | null {
    const a = this.adapter?.() ?? null;
    if (!a || !a.ready || !a.engine) return null;
    const t = a.engine.state().time;
    return Number.isFinite(t) && t >= 0 ? t : null;
  }

  roomPosition(media?: { id: string | number; season?: number | null; episode?: number | null }): number | null {
    const c = this.client;
    if (!c?.room || !c.state || c.status !== 'open') return null;
    if (media) {
      const m = c.room.media;
      if (String(m.tmdbId) !== String(media.id) || (m.season ?? null) !== (media.season ?? null) || (m.episode ?? null) !== (media.episode ?? null)) return null;
    }
    const t = expectedPosition(c.state, c.serverNow());
    return Number.isFinite(t) && t >= 0 ? t : null;
  }

  async launchRoom(choice?: LaunchChoice | null, opts: { hold?: boolean } = {}): Promise<void> {
    const room = this.client?.room ?? this.room;
    if (!room) return;
    const req = requestOfRoom(room, this.client?.room?.media ?? room.media);
    if (!req) throw new UserApiError(0, 'media_unsupported');
    if (!this.launcher) throw new UserApiError(0, 'player_unavailable');
    if (opts.hold) this.holdLaunch();
    const held = this.launchTimer;
    try {
      await this.launcher(req, { ...this.launchOptions(), ...(choice ? { chosen: choice.view, chosenLoaded: choice.loaded } : {}) });
      const a = this.adapter?.() ?? null;
      if (held !== null && this.launchTimer === held && (!a || !a.ready)) this.releaseLaunch();
    } catch (err) {
      this.releaseLaunch();
      throw err;
    }
  }

  private holdLaunch(): void {
    const c = this.client;
    if (!c || !c.v3 || c.settings.waitLate === 'off' || this.launchTimer !== null) return;
    c.sendBuffering(false, 0);
    this.launchTimer = setTimeout(() => this.releaseLaunch(), LAUNCH_HOLD_MAX_MS);
  }

  private releaseLaunch(): void {
    if (this.launchTimer === null) return;
    clearTimeout(this.launchTimer);
    this.launchTimer = null;
    this.client?.sendBuffering(true, 0);
  }

  sourceFailing(): void {
    if (!this.client?.room) return;
    this.holdLaunch();
  }

  sourceFailed(): void {
    this.releaseLaunch();
  }

  async connect(roomId: string, profileId: string, lobby = false): Promise<void> {
    this.leave();
    const gen = this.connectGen;
    this.lobby = lobby;
    this.endReason = '';
    this.profileId = profileId;
    const first = await joinParty(roomId, profileId);
    if (gen !== this.connectGen) return;
    this.room = first.room;
    let ticket: JoinTicket | null = first;
    const client = new PartyClient({
      connect: async () => {
        const t = ticket ?? (await joinParty(roomId, profileId));
        ticket = null;
        return openSocket(socketUrl(requireBase(), t.wsPath)) as unknown as SocketLike;
      },
    });
    this.client = client;
    this.controller = new PartyController(client);
    const mine = <T>(fn: (v: T) => void) => (v: T) => { if (this.client === client) fn(v); };
    client.on('status', mine(() => this.emit()));
    client.on('participants', () => this.onParticipants(client));
    client.on('welcome', mine((w) => {
      this.room = w.room;
      this.readyDeclared = false;
      this.sentSource = null;
      this.controller?.reset();
      const a = this.lastAdapter;
      const m = w.room.media;
      const sameTitle = !!a && a.req.id === String(m.tmdbId);
      const sameEpisode = !!a && (a.cur.season ?? null) === (m.season ?? null) && (a.cur.episode ?? null) === (m.episode ?? null);
      if (a?.ready && !this.lobby && sameTitle && (client.isHost || sameEpisode)) {
        this.declareReady(client, a);
        if (client.isHost) this.announceEpisode(client, a);
      }
      this.emit();
    }));
    client.on('source', mine((s) => { if (this.room) this.room = { ...this.room, fingerprint: s.fingerprint, language: s.language }; this.emit(); }));
    client.on('host', mine(() => { this.controller?.reset(); this.emit(); }));
    client.on('media', mine((m) => this.onMedia(m)));
    client.on('end', mine((reason) => { this.endReason = reason; this.controller?.release(playerOf(this.adapter?.() ?? null)); this.emit(); }));
    client.on('error', mine((code) => { const text = partyErrorText(code); if (!text) return; this.lastError = text; this.emit(); }));
    client.start();
    this.emit();
  }

  lastError = '';
  private connectGen = 0;
  lobby = false;
  private readyDeclared = false;
  private sentSource: string | null = null;
  private launchTimer: ReturnType<typeof setTimeout> | null = null;

  async joinAndPlay(roomId: string, profileId: string): Promise<void> {
    await this.connect(roomId, profileId);
    const room = this.room;
    if (!room) return;
    const req = requestOfRoom(room);
    if (!req) throw new UserApiError(0, 'media_unsupported');
    if (!this.launcher) throw new UserApiError(0, 'player_unavailable');
    await this.launcher(req, this.launchOptions());
  }

  private launchOptions(): LaunchOptions {
    const room = this.client?.room ?? this.room;
    return {
      resume: 'none',
      prefer: (views) => pickByFingerprint(views, this.client?.room?.fingerprint ?? this.room?.fingerprint ?? null),
      partyLang: room?.language,
      partyFingerprint: room?.fingerprint ?? null,
      hostLabel: this.client?.participants.find((p) => p.host)?.quality ?? null,
    };
  }

  leave(): void {
    this.connectGen += 1;
    const c = this.client;
    this.controller?.release(playerOf(this.adapter?.() ?? null));
    this.client = null;
    this.controller = null;
    this.room = null;
    this.pending = null;
    this.pendingInvites = [];
    this.announced = '';
    this.readyDeclared = false;
    this.sentSource = null;
    if (this.launchTimer !== null) clearTimeout(this.launchTimer);
    this.launchTimer = null;
    this.lobby = false;
    this.stopRelay();
    if (c) c.close();
    this.emit();
  }

  async createInvite(rotate = false): Promise<{ roomId: string; token: string; expiresAt: string }> {
    const c = this.client;
    const roomId = c?.room?.id ?? '';
    if (!c || !c.isHost || !roomId) throw new UserApiError(0, 'not_host');
    const inv = await createPartyInviteLink(roomId, this.profileId, rotate);
    return { roomId, token: inv.token, expiresAt: inv.expiresAt };
  }

  waitForHost(ms = 5000): Promise<boolean> {
    const c = this.client;
    if (!c) return Promise.resolve(false);
    if (c.isHost) return Promise.resolve(true);
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const offs: Array<() => void> = [];
      const finish = (ok: boolean) => {
        if (timer !== null) clearTimeout(timer);
        offs.forEach((off) => off());
        resolve(ok);
      };
      const check = () => {
        if (c.isHost) finish(true);
        else if (c.status === 'closed') finish(false);
      };
      offs.push(c.on('welcome', check), c.on('status', check));
      timer = setTimeout(() => finish(c.isHost), ms);
    });
  }

  relayStats(): RelayStats | null {
    return this.relay ? this.relay.stats() : null;
  }

  relayRefused(): boolean {
    return this.relay !== null && this.refusedRelay;
  }

  relayUnavailable(): boolean {
    const c = this.client;
    if (!c || !c.isHost || !c.participants.some((p) => p.guest)) return false;
    const a = this.adapter?.() ?? null;
    if (!a || !a.ready) return false;
    return (a.relayUrl ? a.relayUrl() : null) === null;
  }

  refreshSubtitles(): void {
    if (!this.relay) return;
    const a = this.adapter?.() ?? null;
    this.relay.setSubtitles(buildPartySubtitles(a?.subtitle?.() ?? null));
  }

  guestWarning(): string | null {
    const c = this.client;
    const relay = this.relay;
    const a = this.adapter?.() ?? null;
    if (!c || !c.isHost || !relay || !a) return null;
    return compatWarning(this.sharedFile(a), guestStatuses(c.participants, relay.guestCaps()));
  }

  guestVerdicts(): Map<string, GuestVerdict> {
    const out = new Map<string, GuestVerdict>();
    const c = this.client;
    const relay = this.relay;
    const a = this.adapter?.() ?? null;
    if (!c || !c.isHost || !relay || !a) return out;
    const file = this.sharedFile(a);
    for (const g of guestStatuses(c.participants, relay.guestCaps())) {
      if (g.caps) out.set(g.id, verdictOf(file, g.caps));
    }
    return out;
  }

  private sharedFile(a: SessionAdapter): FileCodecs {
    return this.header && this.header.relay === this.relayKey ? this.header.codecs : fileCodecsOf(a.view);
  }

  async switchToCompatible(): Promise<SwitchResult> {
    const c = this.client;
    const relay = this.relay;
    const a = this.adapter?.() ?? null;
    if (!c || !c.isHost || !relay || !a || !a.sources || !this.switcher) return { status: 'none' };
    const statuses = guestStatuses(c.participants, relay.guestCaps());
    const probed = new Map<SourceLike, FileCodecs>();
    const choice = await chooseCompatibleSource(a.sources(), statuses, a.view?.index ?? null, async (v, signal) => {
      const codecs = await this.candidateCodecs(a, v, signal);
      if (codecs) probed.set(v, codecs);
      return codecs;
    });
    if (!choice) return { status: 'none' };
    const allow = (view: SourceLike): boolean => isCompatibleSource(view, statuses, probed.get(view));
    if (!this.switcher(choice.view, allow)) return { status: 'none' };
    const audioUnverified = choice.codecs ? choice.codecs.audio === null : !audioKnown(choice.view);
    return { status: 'switched', audioUnverified };
  }

  private async candidateCodecs(a: SessionAdapter, view: SourceLike, signal: AbortSignal): Promise<FileCodecs | null> {
    if (!isStreamable(view) || !a.resolveUrl) return null;
    const key = await codecCacheKey(view).catch(() => null);
    const cached = key ? getCodecs(key) : null;
    if (cached) return cached;
    const url = await a.resolveUrl(view, signal);
    if (!url || signal.aborted) return null;
    const codecs = await probeUrl(url);
    if (codecs && key) putCodecs(key, codecs);
    return codecs;
  }

  private readHeader(a: SessionAdapter, url: string, source: RangeSource): void {
    void (async () => {
      const key = await codecCacheKey(a.view).catch(() => null);
      let codecs = key ? getCodecs(key) : null;
      if (!codecs) {
        codecs = await probeSource(source).catch(() => null);
        if (codecs && key) putCodecs(key, codecs);
      }
      if (codecs && this.relayKey === url) {
        this.header = { relay: url, codecs };
        this.emit();
      }
    })();
  }

  private onParticipants(client: PartyClient): void {
    if (this.client === client && this.lastAdapter) this.syncRelay(this.lastAdapter);
    this.emit();
  }

  private syncRelay(a: SessionAdapter): void {
    const c = this.client;
    const guests = !!c && c.isHost && c.participants.some((p) => p.guest);
    const url = guests && a.relayUrl ? a.relayUrl() : null;
    if (!c || !url) {
      this.stopRelay();
      return;
    }
    if (this.relay && this.relayKey === url) return;
    this.stopRelay();
    try {
      const source = this.watchedSource(urlRangeSource({ url }));
      this.relay = new HostRelaySession({ client: c, source });
      this.relayKey = url;
      this.relay.setSubtitles(buildPartySubtitles(a.subtitle?.() ?? null));
      this.readHeader(a, url, source);
      void source.size().catch(() => undefined);
    } catch {
      this.relay = null;
    }
  }

  private watchedSource(base: RangeSource): RangeSource {
    const mark = (refused: boolean): void => {
      if (this.refusedRelay === refused) return;
      this.refusedRelay = refused;
      this.emit();
    };
    const isRefusal = (err: unknown): boolean => err instanceof RelayError && err.code === 'unshareable';
    return {
      mime: base.mime,
      size: () => base.size().then((n) => { mark(false); return n; }, (err: unknown) => { mark(isRefusal(err)); throw err; }),
      read: (start, end, signal) => base.read(start, end, signal).then((b) => { mark(false); return b; }, (err: unknown) => { mark(isRefusal(err)); throw err; }),
    };
  }

  private stopRelay(): void {
    this.relay?.close();
    this.relay = null;
    this.relayKey = '';
    this.refusedRelay = false;
    this.header = null;
  }

  async end(): Promise<void> {
    const c = this.client;
    const id = this.room?.id;
    if (c?.isHost && c.endRoom()) { this.leave(); return; }
    if (id) await endParty(id).catch(() => undefined);
    this.leave();
  }

  private onMedia(m: { media: PartyMedia; fingerprint: Fingerprint | null }): void {
    this.controller?.reset();
    this.emit();
    const room = this.room;
    if (this.lobby) return;
    if (!room || this.client?.isHost || !this.launcher) return;
    const a = this.adapter?.() ?? null;
    const sameEp = a && a.cur.season === (m.media.season ?? null) && a.cur.episode === (m.media.episode ?? null) && a.req.id === String(m.media.tmdbId);
    if (sameEp) return;
    const req = requestOfRoom(room, m.media);
    if (req) void this.launcher(req, this.launchOptions()).catch(() => undefined);
  }

  viewReady(a: SessionAdapter): void {
    this.lastAdapter = a;
    if (this.pending && !this.client && this.available()) {
      const { visibility } = this.pending;
      this.pending = null;
      this.create(a, visibility).then((room) => {
        const pids = this.pendingInvites;
        this.pendingInvites = [];
        this.onCreated?.(room);
        if (pids.length) this.onInvites?.(room, pids);
        this.emit();
      }, (err) => {
        this.lastError = partyCreateErrorText(err);
        const cancel = () => { this.pendingInvites = []; };
        const retry = () => {
          if (this.client || this.adapter?.() !== a || !a.ready) { cancel(); return; }
          this.pending = { visibility };
          this.viewReady(a);
        };
        if (!(err instanceof UserApiError && err.code === 'pin_required') || !this.onCreateError) cancel();
        this.onCreateError?.(err, retry, cancel);
        this.emit();
      });
      return;
    }
    const c = this.client;
    if (!c || !c.room) return;
    this.controller?.reset();
    this.declareReady(c, a);
    this.releaseLaunch();
    if (c.isHost) {
      this.syncSource(c, a);
      this.announceEpisode(c, a);
    } else {
      c.requestSync();
    }
  }

  private announceEpisode(c: PartyClient, a: SessionAdapter): void {
    if (!c.room) return;
    const m = c.room.media;
    const s = a.cur.season ?? null;
    const e = a.cur.episode ?? null;
    const differs = a.req.type === 'tv' && (s !== (m.season ?? null) || e !== (m.episode ?? null));
    const tag = a.req.key + ':' + s + ':' + e;
    if (!differs || s === null || e === null || this.announced === tag) return;
    if (!c.changeEpisode(s, e, shareableFingerprintOf(a.view) ?? undefined)) return;
    this.announced = tag;
    if (!a.switching) this.controller?.arm();
  }

  private declareReady(c: PartyClient, a: SessionAdapter): void {
    if (this.readyDeclared) return;
    if (!c.v3) return;
    this.readyDeclared = true;
    const label = a.view ? sourceLabel(a.view as SourceView) : '';
    c.sendReady(true, label ? label.slice(0, 40) : null);
    c.sendStatus('ready');
  }

  private syncSource(c: PartyClient, a: SessionAdapter): void {
    if (a.view) this.shareSource(c, a.view as SourceView);
  }

  announceSource(view: SourceView): void {
    const c = this.client;
    if (c && c.room && c.isHost) this.shareSource(c, view);
  }

  private shareSource(c: PartyClient, view: SourceView): void {
    const fp = shareableFingerprintOf(view);
    const key = JSON.stringify(fp);
    if (key === this.sentSource || sameFingerprint(c.room?.fingerprint, fp)) return;
    const lang = sourceLangCode(view);
    if (c.sendSource(fp, lang ?? undefined)) this.sentSource = key;
  }

  tick(a: SessionAdapter): void {
    this.lastAdapter = a;
    if (!this.controller) return;
    this.controller.tick(playerOf(a));
    this.syncRelay(a);
  }

  sessionClosed(silent: boolean): void {
    this.lastAdapter = null;
    if (!silent) this.leave();
  }
}

export const partyBridge = new PartyBridge();
