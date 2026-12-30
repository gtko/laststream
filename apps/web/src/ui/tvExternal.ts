import type { MpvEngine } from '../player/engines';
import { NativePlayer, isNativePlayer, nativeAudioTracks, nativeSubtitleTracks, type NativeTrack } from '../player/native';
import { connectShell, isShellEnvironment, mpvAudioTracks, mpvSubtitleTracks, setShellFullscreen, type ShellTransport } from '../player/shell';
import { trackOptions, techFromTracks, NONE } from './tvControls';
import { t as tr } from '../i18n';

interface TvPlugin {
  open(o: { url: string; title: string }): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  setAudioTrack(o: { id: number }): Promise<void>;
  setSubtitleTrack(o: { id: number }): Promise<void>;
  close?(): Promise<void>;
  addListener(ev: string, fn: (d: never) => void): Promise<{ remove(): unknown } | undefined>;
}
type TvMpv = MpvEngine & { onFail?: ((e: unknown) => void) | null };
type StyleProp = 'background' | 'visibility';

let mpv: TvMpv | null = null;
let mpvShell: ShellTransport | null = null;
let shellFs = false;
let nativeHandles: { remove(): unknown }[] = [];
let nativeOpen = false;
let nativePos = -1;
let nativePaused = false;
let nativeAudio: NativeTrack[] = [];
let nativeSubs: NativeTrack[] = [];
let tvSaved: { el: HTMLElement; prop: StyleProp; value: string }[] = [];

function nativePlugin(): TvPlugin | null {
  try {
    const C = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { LaststreamPlayer?: TvPlugin } } }).Capacitor;
    if (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() && C.Plugins && C.Plugins.LaststreamPlayer) return C.Plugins.LaststreamPlayer;
  } catch (_) {}
  return isNativePlayer() ? (NativePlayer as unknown as TvPlugin) : null;
}

export function externalKind() {
  if (nativePlugin()) return 'native';
  return isShellEnvironment() ? 'mpv' : null;
}

export function setTvTransparent(on: unknown, container?: HTMLElement | null): void {
  if (!on) {
    tvSaved.reverse().forEach(({ el, prop, value }) => { el.style[prop] = value; });
    tvSaved = [];
    return;
  }
  if (tvSaved.length || !container) return;
  const chain: HTMLElement[] = [];
  for (let c: HTMLElement | null = container; c; c = c.parentElement) chain.push(c);
  [document.body, document.documentElement].forEach((el) => { if (!chain.includes(el)) chain.push(el); });
  const save = (el: HTMLElement, prop: StyleProp, value: string) => { tvSaved.push({ el, prop, value: el.style[prop] }); el.style[prop] = value; };
  chain.forEach((el) => save(el, 'background', 'transparent'));
  Array.from(document.body.children as HTMLCollectionOf<HTMLElement>).filter((el) => !chain.includes(el) && el.style.visibility !== 'hidden')
    .forEach((el) => save(el, 'visibility', 'hidden'));
  const video = container.querySelector('video');
  if (video) save(video, 'visibility', 'hidden');
}

export function externalSample() {
  if (nativeOpen) return { time: nativePos, hasVideo: true, paused: nativePaused };
  if (mpv && mpv.live) {
    const tracks = Array.isArray(mpv.p['track-list']) ? mpv.p['track-list'] : [];
    return { time: Number(mpv.p['time-pos']) || 0, hasVideo: tracks.some((t) => t && t.type === 'video'), paused: !!mpv.p.pause };
  }
  return null;
}

export function externalControls() {
  if (nativeOpen) {
    const p = nativePlugin() as TvPlugin;
    const call = (r: Promise<unknown> | null | undefined) => { if (r && r.catch) r.catch(() => {}); };
    return {
      kind: 'native',
      paused: () => nativePaused,
      togglePause() {
        nativePaused = !nativePaused;
        call(nativePaused ? p.pause() : p.play());
      },
      canVolume: false, muted: () => false, setMuted: () => {}, volume: () => 1, setVolume: () => {},
      canFullscreen: false, fullscreen: () => false, setFullscreen: () => {},
      canPip: false, pip: () => false, setPip: () => {},
      audio: () => trackOptions(nativeAudioTracks(nativeAudio)),
      setAudio: (id: string | number) => call(p.setAudioTrack({ id: Number(id) })),
      subs: () => trackOptions(nativeSubtitleTracks(nativeSubs), tr('Désactivés')),
      setSub: (id: string | number) => call(p.setSubtitleTrack({ id: Number(id) })),
      levels: () => [], setLevel: () => {},
      tech: () => ({}),
    };
  }
  if (mpv && mpv.live) {
    const m = mpv;
    const tl = () => (Array.isArray(m.p['track-list']) ? m.p['track-list'] : []);
    return {
      kind: 'mpv',
      paused: () => !!m.p.pause,
      togglePause: () => { if (m.p.pause) m.play(); else m.pause(); },
      canVolume: true, muted: () => !!m.p.mute, setMuted: (on: boolean) => m.setMuted(on),
      volume: () => (Number(m.p.volume) || 0) / 100, setVolume: (v: number) => m.setVolume(v),
      canFullscreen: !!mpvShell, fullscreen: () => shellFs, setFullscreen: (on: unknown) => exitOrEnterShell(on),
      canPip: false, pip: () => false, setPip: () => {},
      audio: () => trackOptions(mpvAudioTracks(tl())),
      setAudio: (id: string | number) => m.setAudioTrack(id),
      subs: () => trackOptions(mpvSubtitleTracks(tl()), tr('Désactivés')),
      setSub: (id: string | number) => m.setSubtitleTrack(id === NONE ? null : id),
      levels: () => [], setLevel: () => {},
      tech: () => techFromTracks(tl()),
    };
  }
  return null;
}

function exitOrEnterShell(on: unknown) {
  if (!mpvShell) return;
  setShellFullscreen(mpvShell, !!on);
  shellFs = !!on;
}

export function exitExternalFullscreen() {
  if (shellFs) exitOrEnterShell(false);
}

export async function startExternal(kind: string | null, url: string, { title, container, onError, onClosed }: { title?: string; container: HTMLElement | null; onError?: ((e: unknown) => void) | null; onClosed?: (() => void) | null }): Promise<boolean> {
  stopExternal(kind === 'native');
  if (kind === 'native') {
    const p = nativePlugin();
    if (!p) return false;
    try {
      await p.open({ url, title: title || '' });
      nativeOpen = true;
      nativePos = -1;
      nativePaused = false;
      nativeAudio = [];
      nativeSubs = [];
      const add = async (ev: string, fn: (d: never) => void) => { try { const h = await p.addListener(ev, fn); if (h) nativeHandles.push(h); } catch (_) {} };
      await add('progress', (d: { position?: number } | null) => { nativePos = Number(d && d.position) || 0; });
      await add('state', (s: { paused?: boolean } | null) => { nativePaused = !!(s && s.paused); });
      await add('tracks', (t: { audio?: NativeTrack[]; subs?: NativeTrack[] } | null) => { nativeAudio = (t && t.audio) || []; nativeSubs = (t && t.subs) || []; });
      await add('error', (e: unknown) => onError && onError(e));
      await add('closed', () => { nativeOpen = false; stopExternal(); if (onClosed) onClosed(); });
      return true;
    } catch (_) {
      return false;
    }
  }
  const shell = await connectShell();
  if (!shell) return false;
  if (!mpv || mpvShell !== shell) {
    const { MpvEngine } = await import('../player/engines');
    mpv = new MpvEngine(shell, container as HTMLElement) as TvMpv;
    mpvShell = shell;
    mpv.on('error', (e: unknown) => { if (mpv && mpv.onFail) mpv.onFail(e); });
    shell.on('win-set-visibility', (v: unknown) => { const w = v as { fullscreen?: unknown } | null; if (w && typeof w.fullscreen === 'boolean') shellFs = w.fullscreen; });
  }
  mpv.onFail = onError;
  mpv.onClear = (on) => setTvTransparent(on, container);
  await mpv.load({ url });
  return true;
}

export function stopExternal(keepNative?: boolean): void {
  nativeHandles.forEach((h) => { try { h.remove(); } catch (_) {} });
  nativeHandles = [];
  const p = nativePlugin();
  if (!keepNative && nativeOpen && p && typeof p.close === 'function') { try { Promise.resolve(p.close()).catch(() => {}); } catch (_) {} }
  if (!keepNative) { nativeOpen = false; nativePaused = false; nativeAudio = []; nativeSubs = []; }
  if (mpv && mpv.live) { mpv.onFail = null; mpv.destroy(); }
  if (mpv) mpv.onClear = null;
  setTvTransparent(false);
}
