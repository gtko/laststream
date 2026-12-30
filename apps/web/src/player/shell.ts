import { trackLang, audioTrackLabel, codecLabel, langName, type AudioTrack, type SubtitleTrack } from './tracks';
import { setShellServerAddress } from './server';
import { isShellEnvironment, type ShellWindow } from './shellEnv';
import { t as tr } from '../i18n';

export { isShellEnvironment, type ShellWindow };

export interface ShellTransport {
  kind: 'webview2' | 'qt' | 'android';
  send(event: string, args?: unknown): void;
  on(event: string, fn: (args: unknown) => void): void;
  info: Record<string, string>;
}

const MSG_SIGNAL = 1;
const MSG_INIT = 3;
const MSG_INVOKE = 6;

const asShellWindow = (): ShellWindow => window as unknown as ShellWindow;

export function encodeInvoke(event: string, args?: unknown): string {
  return JSON.stringify({ id: 0, type: MSG_INVOKE, args: args === undefined ? [event] : [event, args] });
}

export type ShellMessage =
  | { kind: 'init'; info: Record<string, string> }
  | { kind: 'signal'; event: string; payload: unknown }
  | null;

export function decodeMessage(data: unknown): ShellMessage {
  let m: unknown = data;
  if (typeof m === 'string') { try { m = JSON.parse(m); } catch { return null; } }
  const r = m as { type?: number; data?: { transport?: { properties?: unknown } }; args?: unknown } | null;
  if (!r || typeof r !== 'object') return null;
  if (r.type === MSG_INIT) {
    const props = r.data?.transport?.properties;
    const info: Record<string, string> = {};
    if (Array.isArray(props)) {
      for (const p of props) if (Array.isArray(p) && p.length >= 4 && typeof p[1] === 'string' && p[1]) info[p[1]] = String(p[3]);
    }
    return { kind: 'init', info };
  }
  if (r.type === MSG_SIGNAL && Array.isArray(r.args) && typeof r.args[0] === 'string') return { kind: 'signal', event: r.args[0], payload: r.args[1] };
  return null;
}

function emitter() {
  const listeners = new Map<string, Array<(a: unknown) => void>>();
  return {
    on: (event: string, fn: (a: unknown) => void): void => { listeners.set(event, [...(listeners.get(event) ?? []), fn]); },
    emit: (event: string, payload: unknown): void => { (listeners.get(event) ?? []).forEach((fn) => { try { fn(payload); } catch {} }); },
  };
}

export function createWebviewTransport(win: ShellWindow, timeoutMs = 2500): Promise<ShellTransport | null> {
  const wv = win.chrome?.webview;
  if (!wv) return Promise.resolve(null);
  if (win.qt?.webChannelTransport && typeof win.qt.webChannelTransport.onmessage !== 'function') win.qt.webChannelTransport.onmessage = () => undefined;
  const bus = emitter();
  bus.on('player-capabilities', recordPlayerCapabilities);
  return new Promise((resolve) => {
    let done = false;
    const transport: ShellTransport = {
      kind: 'webview2',
      info: {},
      send: (event, args) => { try { wv.postMessage(encodeInvoke(event, args)); } catch {} },
      on: bus.on,
    };
    const finish = (ok: boolean): void => { if (!done) { done = true; clearTimeout(timer); resolve(ok ? transport : null); } };
    const timer = setTimeout(() => finish(false), timeoutMs);
    wv.addEventListener('message', (ev) => {
      const m = decodeMessage(ev.data);
      if (!m) return;
      if (m.kind === 'init') {
        transport.info = m.info;
        recordInfoCapabilities(m.info);
        if (m.info.streamingServerUrl) setShellServerAddress(m.info.streamingServerUrl);
        finish(true);
      } else {
        bus.emit(m.event, m.payload);
      }
    });
    try { wv.postMessage(JSON.stringify({ id: 0, type: MSG_INIT })); } catch { finish(false); }
  });
}

function loadScript(src: string, timeoutMs = 2500): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    s.src = src;
    s.onload = () => { clearTimeout(timer); resolve(); };
    s.onerror = () => { clearTimeout(timer); reject(new Error('script')); };
    document.head.appendChild(s);
  });
}

async function createQtTransport(win: ShellWindow): Promise<ShellTransport | null> {
  try {
    if (!win.QWebChannel) await loadScript('qrc:///qtwebchannel/qwebchannel.js');
    const Channel = win.QWebChannel;
    if (!Channel) return null;
    const t = await new Promise<{ onEvent: (ev: string, args: unknown) => void; event: { connect: (fn: (ev: string, args: unknown) => void) => void }; serverAddress?: string } | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 2500);
      new Channel(win.qt?.webChannelTransport, (ch) => {
        clearTimeout(timer);
        resolve((ch.objects.transport as never) ?? null);
      });
    });
    if (!t) return null;
    const bus = emitter();
    bus.on('player-capabilities', recordPlayerCapabilities);
    t.event.connect((ev, args) => {
      let a = args;
      if (typeof a === 'string') { try { a = JSON.parse(a); } catch {} }
      bus.emit(ev, a);
    });
    if (typeof t.serverAddress === 'string') setShellServerAddress(t.serverAddress);
    const rawInfo = (t as { info?: unknown }).info;
    const info: Record<string, string> = rawInfo && typeof rawInfo === 'object' ? (rawInfo as Record<string, string>) : {};
    recordInfoCapabilities(info);
    const transport: ShellTransport = { kind: 'qt', info, send: (event, args) => t.onEvent(event, args), on: bus.on };
    transport.on('server-address', (a) => { if (typeof a === 'string') setShellServerAddress(a); });
    return transport;
  } catch {
    return null;
  }
}

let connecting: Promise<ShellTransport | null> | null = null;
let announced = false;

export type ShellBackend = 'mpv' | 'libvlc';
const SHELL_BACKENDS: readonly ShellBackend[] = ['mpv', 'libvlc'];
let backends: ShellBackend[] | null = null;

let frames = false;

let pictures = false;

export function recordPlayerCapabilities(payload: unknown): void {
  const p = payload as { backends?: unknown; frame?: unknown; picture?: unknown } | null | undefined;
  const list = p?.backends;
  if (!Array.isArray(list)) return;
  backends = SHELL_BACKENDS.filter((b) => list.includes(b));
  frames = p?.frame === true;
  pictures = p?.picture === true;
}

export function shellHasPictures(): boolean {
  return pictures;
}

export function shellHasFrames(): boolean {
  return frames;
}

export function recordInfoCapabilities(info: Record<string, unknown> | null | undefined): void {
  const raw = info?.playerBackends;
  if (typeof raw !== 'string') return;
  let list: unknown;
  try { list = JSON.parse(raw); } catch { return; }
  recordPlayerCapabilities({ backends: list });
}

export function shellHasLibvlc(): boolean {
  return backends?.includes('libvlc') ?? false;
}

export function connectShell(win: ShellWindow = asShellWindow()): Promise<ShellTransport | null> {
  if (!isShellEnvironment(win)) return Promise.resolve(null);
  if (connecting) return connecting;
  connecting = win.chrome?.webview ? createWebviewTransport(win) : createQtTransport(win);
  return connecting;
}

export function resetShell(): void {
  connecting = null;
  announced = false;
  backends = null;
  frames = false;
  pictures = false;
}

export function announceShellReady(win: ShellWindow = asShellWindow()): Promise<boolean> {
  if (announced) return Promise.resolve(false);
  announced = true;
  return connectShell(win).then((t) => { if (t) t.send('app-ready'); return !!t; });
}


export function setShellFullscreen(t: ShellTransport, fullscreen: boolean): void {
  t.send('win-set-visibility', { fullscreen });
}

export function setShellPip(t: ShellTransport, pip: boolean): void {
  t.send('win-set-pip', { pip });
}

export function startShellDrag(t: ShellTransport): void {
  t.send('win-drag');
}

export function backStep(ctx: { panelOpen: boolean; shellFullscreen: boolean; docFullscreen: boolean; shellPip?: boolean }): 'panel' | 'shell-pip' | 'shell-fullscreen' | 'doc-fullscreen' | 'close' {
  if (ctx.panelOpen) return 'panel';
  if (ctx.shellPip) return 'shell-pip';
  if (ctx.shellFullscreen) return 'shell-fullscreen';
  if (ctx.docFullscreen) return 'doc-fullscreen';
  return 'close';
}

export function openExternal(t: ShellTransport, url: string): void {
  t.send('open-external', url);
}

export interface MpvTrack {
  id: number;
  type: string;
  lang?: string;
  title?: string;
  codec?: string;
  'audio-channels'?: number;
  selected?: boolean;
  external?: boolean;
  forced?: boolean;
}

const IMAGE = new Set(['pgs', 'hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle', 'dvdsub']);

export function mpvAudioTracks(list: readonly MpvTrack[]): AudioTrack[] {
  return list.filter((t) => t.type === 'audio').map((t) => {
    const lang = trackLang(t.lang, t.title);
    return { id: String(t.id), title: t.title || '', lang, codec: (t.codec ?? '').toLowerCase(), channels: t['audio-channels'] ?? 0, selected: !!t.selected, label: audioTrackLabel({ lang, title: t.title, codec: t.codec, channels: t['audio-channels'] }) };
  });
}

export function mpvSubtitleTracks(list: readonly MpvTrack[]): SubtitleTrack[] {
  return list.filter((t) => t.type === 'sub').map((t): SubtitleTrack => {
    const lang = trackLang(t.lang, t.title);
    const codec = (t.codec ?? '').toLowerCase();
    return {
      id: String(t.id), title: t.title || '', lang, codec, forced: !!t.forced, origin: 'embedded', renderable: true, engineId: t.id, selected: !!t.selected,
      label: (lang ? langName(lang) : t.title || tr('Sous-titres')) + (t.forced ? ' ' + tr('(forcés)') : '') + (codec ? ' · ' + codecLabel(codec) : '') + (IMAGE.has(codec) ? '' : ''),
    };
  });
}

export function mpvVersionAtLeast(version: string, min: string): boolean {
  const p = (v: string): number[] => v.replace(/^mpv\s*/i, '').split('.').slice(0, 2).map((x) => parseInt(x, 10) || 0);
  const [a0 = 0, a1 = 0] = p(version);
  const [b0 = 0, b1 = 0] = p(min);
  return a0 > b0 || (a0 === b0 && a1 >= b1);
}

export function loadfileArgs(url: string, startAt: number, newSyntax: boolean): string[] {
  if (!(startAt > 0)) return [url];
  return newSyntax ? [url, 'replace', '-1', 'start=+' + startAt] : [url, 'replace', 'start=+' + startAt];
}
