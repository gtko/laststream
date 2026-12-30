import { isAndroidApp } from '../data/config';
import { isShellEnvironment } from './shell';
import type { RemoteState } from './castLogic';

export const CAST_SDK_URL = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
const SDK_TIMEOUT_MS = 10_000;

interface CastSession {
  getCastDevice(): { friendlyName?: string };
  loadMedia(req: unknown): Promise<unknown>;
}
interface CastContext {
  setOptions(o: Record<string, unknown>): void;
  getCastState(): string;
  getCurrentSession(): CastSession | null;
  requestSession(): Promise<unknown>;
  endCurrentSession(stopCasting: boolean): void;
  addEventListener(type: string, fn: (e: { castState?: string }) => void): void;
}
interface RemotePlayer { isConnected: boolean; currentTime: number; duration: number; isPaused: boolean; playerState: string | null }
interface RemoteController {
  addEventListener(type: string, fn: () => void): void;
  removeEventListener(type: string, fn: () => void): void;
  playOrPause(): void;
  seek(): void;
}
interface CastFramework {
  CastContext: { getInstance(): CastContext };
  CastContextEventType: { CAST_STATE_CHANGED: string };
  CastState: { NO_DEVICES_AVAILABLE: string };
  RemotePlayer: new () => RemotePlayer;
  RemotePlayerController: new (player: RemotePlayer) => RemoteController;
  RemotePlayerEventType: { ANY_CHANGE: string };
}
interface ChromeCast {
  AutoJoinPolicy: { ORIGIN_SCOPED: string };
  Image: new (url: string) => unknown;
  media: {
    DEFAULT_MEDIA_RECEIVER_APP_ID: string;
    StreamType: { BUFFERED: string };
    MediaInfo: new (url: string, contentType: string) => Record<string, unknown>;
    GenericMediaMetadata: new () => Record<string, unknown>;
    LoadRequest: new (info: unknown) => Record<string, unknown>;
  };
}
export interface CastWindow {
  cast?: { framework?: CastFramework };
  chrome?: { cast?: ChromeCast };
  __onGCastApiAvailable?: (ok: boolean) => void;
}

const win = (): CastWindow => globalThis as unknown as CastWindow;

export function castPossible(): boolean {
  if (isAndroidApp() || isShellEnvironment()) return false;
  return typeof win().chrome === 'object' && /Chrome\//.test(navigator.userAgent);
}

let sdk: Promise<CastFramework | null> | null = null;
let remote: { player: RemotePlayer; ctl: RemoteController } | null = null;

export function loadCastSdk(): Promise<CastFramework | null> {
  if (sdk) return sdk;
  if (!castPossible()) return Promise.resolve(null);
  sdk = new Promise<CastFramework | null>((resolve) => {
    const w = win();
    const timer = setTimeout(() => resolve(null), SDK_TIMEOUT_MS);
    const ready = (ok: boolean) => {
      clearTimeout(timer);
      const fw = w.cast && w.cast.framework;
      const cc = w.chrome && w.chrome.cast;
      if (!ok || !fw || !cc) { resolve(null); return; }
      try {
        fw.CastContext.getInstance().setOptions({ receiverApplicationId: cc.media.DEFAULT_MEDIA_RECEIVER_APP_ID, autoJoinPolicy: cc.AutoJoinPolicy.ORIGIN_SCOPED });
        resolve(fw);
      } catch { resolve(null); }
    };
    if (w.cast && w.cast.framework) { ready(true); return; }
    w.__onGCastApiAvailable = ready;
    const s = document.createElement('script');
    s.src = CAST_SDK_URL;
    s.async = true;
    s.onerror = () => { clearTimeout(timer); resolve(null); };
    document.head.appendChild(s);
  });
  return sdk;
}

export async function watchCastAvailability(fn: (available: boolean) => void): Promise<void> {
  const fw = await loadCastSdk();
  if (!fw) { fn(false); return; }
  const ctx = fw.CastContext.getInstance();
  const update = (state: string) => fn(state !== fw.CastState.NO_DEVICES_AVAILABLE);
  ctx.addEventListener(fw.CastContextEventType.CAST_STATE_CHANGED, (e) => update(e.castState || ctx.getCastState()));
  update(ctx.getCastState());
}

export interface CastMedia {
  url: string;
  contentType: string;
  startAt: number;
  title: string;
  subtitle?: string;
  poster?: string;
}

export class CastError extends Error {
  constructor(readonly code: string) { super('cast:' + code); }
}

export async function startCast(media: CastMedia): Promise<string> {
  const fw = await loadCastSdk();
  const cc = win().chrome && win().chrome!.cast;
  if (!fw || !cc) throw new CastError('unavailable');
  const ctx = fw.CastContext.getInstance();
  let session = ctx.getCurrentSession();
  if (!session) {
    try { await ctx.requestSession(); } catch (e) { throw new CastError(typeof e === 'string' ? e : 'session_error'); }
    session = ctx.getCurrentSession();
  }
  if (!session) throw new CastError('session_error');
  const info = new cc.media.MediaInfo(media.url, media.contentType);
  info.streamType = cc.media.StreamType.BUFFERED;
  const meta = new cc.media.GenericMediaMetadata();
  meta.title = media.title;
  if (media.subtitle) meta.subtitle = media.subtitle;
  if (media.poster) meta.images = [new cc.Image(media.poster)];
  info.metadata = meta;
  const req = new cc.media.LoadRequest(info);
  req.currentTime = media.startAt;
  req.autoplay = true;
  try { await session.loadMedia(req); } catch (e) { throw new CastError(typeof e === 'string' ? e : 'load_failed'); }
  return session.getCastDevice().friendlyName || '';
}

const snapshot = (pl: RemotePlayer): RemoteState => ({ time: pl.currentTime || 0, duration: pl.duration || 0, paused: !!pl.isPaused });

export async function followRemote(onState: (s: RemoteState) => void, onEnd: (finished: boolean, last: RemoteState) => void): Promise<() => void> {
  const fw = await loadCastSdk();
  if (!fw) return () => undefined;
  if (!remote) { const player = new fw.RemotePlayer(); remote = { player, ctl: new fw.RemotePlayerController(player) }; }
  const { player, ctl } = remote;
  let on = true;
  let started = false;
  let last = snapshot(player);
  const type = fw.RemotePlayerEventType.ANY_CHANGE;
  const off = () => { on = false; ctl.removeEventListener(type, listener); };
  const listener = () => {
    if (!on) return;
    if (!player.isConnected) { off(); onEnd(false, last); return; }
    if (player.playerState === 'PLAYING' || player.playerState === 'BUFFERING') started = true;
    if (started && player.playerState === 'IDLE') { off(); onEnd(true, last); return; }
    if (player.duration > 0) { last = snapshot(player); onState(last); }
  };
  ctl.addEventListener(type, listener);
  return off;
}

export function remoteTogglePlay(): void {
  if (remote && remote.player.isConnected) remote.ctl.playOrPause();
}

export function remoteSeek(time: number): void {
  if (!remote || !remote.player.isConnected) return;
  remote.player.currentTime = Math.max(0, time);
  remote.ctl.seek();
}

export function stopCast(): void {
  const fw = win().cast && win().cast!.framework;
  if (!fw) return;
  try { fw.CastContext.getInstance().endCurrentSession(true); } catch {}
}

export function resetCastForTests(): void {
  sdk = null;
  remote = null;
}
