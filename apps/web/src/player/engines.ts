import { audioTrackLabel, langName, trackLang, type AudioTrack, type SubtitleTrack } from './tracks';
import { nativeAudioTracks, nativeSubtitleTracks, type LaststreamPlayerPlugin, type NativeOpenOptions, type NativeTrack } from './native';
import { loadfileArgs, mpvAudioTracks, mpvSubtitleTracks, mpvVersionAtLeast, shellHasLibvlc, type MpvTrack, type ShellBackend } from './shell';
import { marginProps, mpvMargins, sameMargins, ZERO_MARGINS, type MpvMargins, type Rect } from './mini';
import { isFull } from './playerState';
import { PageHole } from './minihole';
import { playbackMoved, watchFrameProof } from './frameProof';
import { getBufferLevel, hlsBuffer, mpvBufferProps } from './bufferLevel';
import { t as tr } from '../i18n';
import { corsRefused, mediaGraphOf, mpvNightAf, nightStored, refuseCors, routableSource, storeNight } from './nightPref';
import type Hls from 'hls.js';
import type { Listener, MpvIpc, PictureLayer, PictureProfile, WebAudioFallback, MpvProps, NativeData, NativeListen, NativeState, ShellArgs, VideoAudioTrack, VideoWithTracks } from './engineTypes';

export class Emitter {
  ls = new Map<string, Listener[]>();
  on(ev: string, fn: Listener): this { this.ls.set(ev, [...(this.ls.get(ev) || []), fn]); return this; }
  emit(ev: string, ...a: unknown[]): void { (this.ls.get(ev) || []).forEach((fn) => { try { (fn as (...x: unknown[]) => unknown)(...a); } catch (_) {} }); }
}

function safePlay(v: HTMLMediaElement): Promise<void> {
  try {
    const r = v.play();
    if (r && typeof r.catch === 'function') return r.catch(() => {});
  } catch (_) {}
  return Promise.resolve();
}

let hlsPromise: Promise<typeof Hls> | null = null;
function loadHls(): Promise<typeof Hls> {
  if (!hlsPromise) {
    hlsPromise = import('hls.js').then((m) => m.default);
    hlsPromise.catch(() => { hlsPromise = null; });
  }
  return hlsPromise;
}

const VIDEO_EVENTS = ['timeupdate', 'play', 'pause', 'volumechange', 'ratechange', 'progress', 'waiting', 'playing', 'seeking', 'seeked', 'loadedmetadata', 'durationchange', 'canplay'];

export class HtmlEngine extends Emitter {
  kind = 'html';
  video: HTMLVideoElement;
  hls: Hls | null = null;
  pendingStart = 0;
  hlsSubIndex = -1;
  audio: WebAudioFallback | null = null;
  net = 0;
  media = 0;
  night = false;
  nightNow = 'off';
  corsTry: { url: string; startAt: number } | null = null;
  picture: PictureProfile | null = null;
  pictureNow = 'off';
  pic: PictureLayer | null = null;
  pictureSync: (() => void) | null = null;
  pixelsWanted: () => boolean = () => false;
  constructor(video: HTMLVideoElement) {
    super();
    this.video = video;
    VIDEO_EVENTS.forEach((e) => video.addEventListener(e, () => this.emit('state')));
    video.addEventListener('ended', () => this.emit('ended'));
    video.addEventListener('error', () => {
      if (!video.getAttribute('src') && !this.hls) return;
      if (this.corsTry && this.retryWithoutCors()) return;
      this.emit('error', new Error('media-error:' + (video.error ? video.error.code : '?')));
    });
    video.addEventListener('loadedmetadata', () => { this.corsTry = null; void this.syncNight(); if (this.pictureSync) this.pictureSync(); });
    video.addEventListener('loadedmetadata', () => {
      if (this.pendingStart > 0 && !this.hls) { try { video.currentTime = this.pendingStart; } catch (_) {} }
      this.pendingStart = 0;
      this.emit('tracks');
      this.emit('ready');
    });
    const al = (video as VideoWithTracks).audioTracks;
    if (al && al.addEventListener) { al.addEventListener('addtrack', () => this.emit('tracks')); al.addEventListener('change', () => this.emit('tracks')); }
  }

  async load({ url, hls, startAt }: { url: string; hls?: boolean; startAt?: number | null }): Promise<void> {
    this.teardown();
    const v = this.video;
    if (this.pic) this.pic.reset();
    this.pendingStart = startAt || 0;
    this.night = nightStored();
    this.nightNow = this.night ? 'unavailable' : 'off';
    if (!hls) {
      this.setCors(url, startAt);
      v.preload = 'auto';
      v.src = url;
      safePlay(v);
      return;
    }
    const H = await loadHls();
    if (H && H.isSupported()) {
      const h = new H({
        startPosition: (startAt as number) > 0 ? startAt : -1,
        ...hlsBuffer(getBufferLevel()),
        manifestLoadingMaxRetry: 3,
        levelLoadingMaxRetry: 4,
        fragLoadingMaxRetry: 5,
        subtitleDisplay: false,
        enableWebVTT: true,
        autoStartLoad: false,
      } as ConstructorParameters<typeof Hls>[0]);
      this.hls = h;
      h.on(H.Events.MANIFEST_PARSED, () => {
        this.emit('tracks');
        h.startLoad((startAt as number) > 0 ? startAt as number : -1);
        safePlay(v);
      });
      h.on(H.Events.AUDIO_TRACKS_UPDATED, () => this.emit('tracks'));
      h.on(H.Events.AUDIO_TRACK_SWITCHED, () => this.emit('tracks'));
      h.on(H.Events.SUBTITLE_TRACKS_UPDATED, () => this.emit('tracks'));
      h.on(H.Events.FRAG_LOADED, () => { this.net = 0; this.media = 0; });
      h.on(H.Events.ERROR, (_e, d) => {
        if (!d || !d.fatal) return;
        if (d.type === H.ErrorTypes.NETWORK_ERROR && this.net++ < 2) h.startLoad();
        else if (d.type === H.ErrorTypes.MEDIA_ERROR && this.media++ < 2) h.recoverMediaError();
        else this.emit('error', new Error('hls:' + (d.details || d.type)));
      });
      h.loadSource(url);
      h.attachMedia(v);
    } else if (v.canPlayType('application/vnd.apple.mpegurl')) {
      this.setCors(url, startAt);
      v.preload = 'auto';
      v.src = url;
      safePlay(v);
    } else {
      throw new Error('hls-unsupported');
    }
  }

  setCors(url: string, startAt: number | null | undefined): void {
    const v = this.video;
    this.corsTry = null;
    const base = globalThis.location ? location.href : '';
    if ((mediaGraphOf(v) || this.picture || (this.pixelsWanted() && !corsRefused(url))) && !routableSource(url, null, base)) {
      v.crossOrigin = 'anonymous';
      this.corsTry = { url, startAt: startAt || 0 };
    } else v.removeAttribute('crossorigin');
  }

  retryWithoutCors() {
    const t = this.corsTry;
    const v = this.video;
    this.corsTry = null;
    if (!t || v.readyState > 0) return false;
    v.removeAttribute('crossorigin'); refuseCors(t.url);
    this.pendingStart = t.startAt;
    v.src = t.url;
    safePlay(v);
    if (this.picture) this.pictureNow = 'unavailable';
    if (!mediaGraphOf(v)) return true;
    this.nightNow = 'unavailable';
    this.emit('notice', { kind: 'cors-silent', message: tr('Cette source refuse le traitement du son : recharge la page pour l’entendre.') });
    return true;
  }

  setNight(on: boolean): Promise<string> {
    this.night = !!on;
    return this.syncNight();
  }

  async syncNight(): Promise<string> {
    const on = this.night;
    if (this.audio) {
      this.audio.setNight(on);
      this.nightNow = on ? 'on' : 'off';
    } else {
      const v = this.video;
      const night = on || mediaGraphOf(v) ? await import('./nightAudio') : null;
      const graph = !night ? null : on ? await night.ensureMediaGraph(v) : mediaGraphOf(v);
      if (night && graph) night.nightRouteOf(graph).set(on && this.night);
      const audible = routableSource(v.currentSrc || v.src, v.crossOrigin, globalThis.location ? location.href : '');
      this.nightNow = !on ? 'off' : graph && audible ? 'on' : 'unavailable';
    }
    this.emit('state');
    return this.nightNow;
  }

  nightState() { return this.nightNow; }

  attachAudio(fb: WebAudioFallback): void {
    this.detachAudio();
    this.audio = fb;
    void this.syncNight();
    this.emit('state');
  }

  detachAudio() {
    const fb = this.audio;
    if (!fb) return;
    this.audio = null;
    const muted = fb.muted;
    try { fb.destroy(); } catch (_) {}
    this.video.muted = muted;
    this.emit('state');
  }

  teardown() {
    this.detachAudio();
    if (this.hls) { try { this.hls.destroy(); } catch (_) {} this.hls = null; }
    this.hlsSubIndex = -1;
  }

  destroy() {
    this.teardown();
    const v = this.video;
    try { v.pause(); } catch (_) {}
    v.removeAttribute('src');
    try { v.load(); } catch (_) {}
  }

  play() { if (this.audio && this.audio.holding) return Promise.resolve(); return safePlay(this.video); }
  pause() { if (this.audio && this.audio.holding) this.audio.cancelHold(); this.video.pause(); }
  seek(t: number): void { try { this.video.currentTime = Math.max(0, t); } catch (_) {} }
  setVolume(v: number): void { this.video.volume = Math.min(1, Math.max(0, v)); if (this.audio) this.audio.setVolume(v); }
  setMuted(m: boolean): void { if (this.audio) this.audio.setMuted(m); else this.video.muted = !!m; }
  setRate(r: number): void { this.video.playbackRate = r; }

  state() {
    const v = this.video;
    const a = this.audio;
    const wait = !!(a && a.holding);
    const ranges: Array<[number, number]> = [];
    for (let i = 0; i < v.buffered.length; i++) ranges.push([v.buffered.start(i), v.buffered.end(i)]);
    const at = v.currentTime || 0;
    const hold = ranges.find(([s, e]) => at >= s - 0.3 && at <= e);
    return {
      time: at,
      cacheTime: hold ? hold[1] : 0,
      duration: Number.isFinite(v.duration) ? v.duration : 0,
      paused: v.paused && !wait,
      ended: v.ended,
      seeking: v.seeking,
      buffering: wait || (!v.paused && !v.ended && v.readyState < 3),
      soundWait: wait,
      buffered: ranges,
      volume: v.volume,
      muted: a ? a.muted : v.muted,
      rate: v.playbackRate,
      pip: document.pictureInPictureElement === v,
    };
  }

  audioTracks(): AudioTrack[] {
    if (this.hls && this.hls.audioTracks && this.hls.audioTracks.length) {
      return this.hls.audioTracks.map((t, i) => {
        const lang = trackLang(t.lang || (t as { language?: string }).language, t.name);
        const ch = parseInt(t.channels as string, 10) || 0;
        return { id: String(i), title: t.name || '', lang, codec: String(t.audioCodec || '').toLowerCase(), channels: ch, selected: i === (this.hls as Hls).audioTrack, label: audioTrackLabel({ lang, title: t.name, codec: t.audioCodec, channels: ch }) };
      });
    }
    const al = (this.video as VideoWithTracks).audioTracks;
    if (al && al.length) {
      return Array.from({ length: al.length }, (_, i) => {
        const t = al[i] as VideoAudioTrack;
        const lang = trackLang(t.language, t.label);
        return { id: String(i), title: t.label || '', lang, codec: '', channels: 0, selected: !!t.enabled, label: audioTrackLabel({ lang, title: t.label }) };
      });
    }
    return [];
  }

  setAudioTrack(id: string | number): boolean {
    const i = Number(id);
    if (this.hls && this.hls.audioTracks && this.hls.audioTracks.length) { this.hls.audioTrack = i; return true; }
    const al = (this.video as VideoWithTracks).audioTracks;
    if (!al || !al.length) return false;
    for (let k = 0; k < al.length; k++) (al[k] as VideoAudioTrack).enabled = k === i;
    return true;
  }

  subtitleTracks(): SubtitleTrack[] {
    if (!this.hls || !this.hls.subtitleTracks) return [];
    return this.hls.subtitleTracks.map((t, i) => {
      const lang = trackLang(t.lang, t.name);
      return { id: 'h' + i, title: t.name || '', lang, codec: 'webvtt', forced: !!t.forced, origin: 'embedded', renderable: true, engineId: i, selected: i === this.hlsSubIndex, label: (lang ? langName(lang) : t.name || tr('Sous-titres')) + (t.forced ? ' ' + tr('(forcés)') : '') };
    });
  }

  setSubtitleTrack(id: string | number | null): void {
    if (!this.hls) return;
    if (id === null) { this.hlsSubIndex = -1; this.hls.subtitleTrack = -1; return; }
    const i = Number(String(id).replace(/^h/, ''));
    this.hlsSubIndex = i;
    this.hls.subtitleDisplay = false;
    this.hls.subtitleTrack = i;
  }

  nativeCues() {
    if (this.hlsSubIndex < 0) return [];
    const tracks = this.video.textTracks;
    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i] as TextTrack;
      if ((t.kind === 'subtitles' || t.kind === 'captions') && t.mode !== 'disabled') {
        if (t.mode === 'showing') t.mode = 'hidden';
        return t.cues ? Array.from(t.cues).map((c) => ({ start: c.startTime, end: c.endTime, text: (c as VTTCue).text })).sort((x, y) => x.start - y.start) : [];
      }
    }
    return [];
  }

  supportsSecondary() { return false; }
  supportsPip() { return !!document.pictureInPictureEnabled && !this.video.disablePictureInPicture; }
  async togglePip() {
    const v = this.video;
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
    else await v.requestPictureInPicture();
  }
}

export class MpvEngine extends Emitter {
  kind = 'mpv';
  ipc: MpvIpc;
  container: HTMLElement;
  backendFixed = false;
  p: MpvProps = { 'time-pos': 0, duration: 0, pause: false, volume: 100, mute: false, speed: 1, 'paused-for-cache': false, seeking: false, 'demuxer-cache-time': 0, 'track-list': [], aid: null, sid: null };
  loaded = false;
  version = '';
  transparent = false;
  coverWait: (() => void) | null = null;
  frameEvents = false;
  frameLoad = 0;
  frameShown = false;
  frameTimer: (() => void) | null = null;
  onClear: ((on: boolean) => void) | null = null;
  miniRect: Rect | null = null;
  margins: MpvMargins = { ...ZERO_MARGINS };
  hole = new PageHole();
  nativeSub = false;
  directOut = false;
  lastEmit = 0;
  live?: boolean; night?: boolean;
  constructor(ipc: MpvIpc, container: HTMLElement) {
    super();
    this.ipc = ipc;
    this.container = container;
    ['time-pos', 'volume', 'pause', 'seeking', 'eof-reached', 'duration', 'track-list', 'paused-for-cache', 'demuxer-cache-time', 'aid', 'sid', 'speed', 'mute', 'mpv-version', 'video-params', 'sub-text', 'secondary-sub-text'].forEach((n) => ipc.send('mpv-observe-prop', n));
    ipc.on('mpv-prop-change', (a) => this.onProp(a as ShellArgs));
    ipc.on('mpv-video-output', (a) => { this.directOut = (a as { direct?: boolean } | null)?.direct === true; this.emit('state'); });
    ipc.on('mpv-event-video-ready', (a) => this.onVideoReady(a as ShellArgs));
    ipc.on('mpv-event-ended', (x) => { const a = x as ShellArgs;
      if (!this.live) return;
      if (a && a.error) this.emit('error', new Error('mpv:' + ((a.error as { message?: string }).message || a.error)));
      else if (!a || !a.reason || a.reason === 'eof' || a.reason === 'other') {
        const { 'time-pos': t, duration: d } = this.p;
        if (!(d && t + 60 < d)) this.emit('ended');
      }
    });
  }

  onProp(a: ShellArgs): void {
    if (!a || !a.name) return;
    if (a.name === 'mpv-version') this.version = String(a.data || '');
    if (!this.live) return;
    this.p[a.name as string] = a.data;
    if (a.name === 'video-params' && a.data) this.onVideoParams();
    if (a.name === 'track-list') { this.emit('tracks'); }
    if (a.name === 'aid' || a.name === 'sid') {
      const type = a.name === 'aid' ? 'audio' : 'sub';
      const list = this.p['track-list'];
      if (Array.isArray(list)) this.p['track-list'] = list.map((t: MpvTrack) => (t.type === type ? { ...t, selected: Number(a.data) === t.id } : t));
      this.emit('tracks');
    }
    if (a.name === 'duration' && (a.data as number) > 0 && !this.loaded) { this.loaded = true; this.emit('ready'); }
    const now = Date.now();
    if (a.name !== 'time-pos' || now - this.lastEmit > 250) { this.lastEmit = now; this.emit('state'); }
  }

  onVideoReady(a: ShellArgs): void {
    if (!a) return;
    this.frameEvents = true;
    const id = Number(a.loadId) || 0;
    if (!a.ready) {
      this.frameLoad = id;
      this.frameShown = false;
      return;
    }
    if (id !== this.frameLoad || this.frameShown) return;
    this.markFrame();
  }

  onVideoParams() {
    if (!this.frameEvents || this.frameShown) { this.showVideo(); return; }
    if (this.frameTimer) return;
    const from = Number(this.p['time-pos']) || 0;
    this.frameTimer = watchFrameProof(() => playbackMoved(from, Number(this.p['time-pos']) || 0, !!this.p['paused-for-cache']),
      () => !this.live || this.frameShown, () => { this.frameTimer = null; this.markFrame(); });
  }

  markFrame(): void {
    this.frameTimer?.(); this.frameTimer = null;
    this.frameShown = true;
    if (this.p['video-params']) this.showVideo();
    this.emit('state');
  }

  waitingFrame() {
    return this.frameEvents && !this.frameShown;
  }

  showVideo() {
    if (!this.live || this.transparent) return;
    if (isFull() && !document.body.classList.contains('lp-covered')) {
      if (!this.coverWait) {
        this.coverWait = () => { this.clearCoverWait(); this.showVideo(); };
        window.addEventListener('lsplayer:covered', this.coverWait);
        window.addEventListener('lsplayer:state', this.coverWait);
      }
      return;
    }
    this.container.classList.add('is-video');
    this.setTransparent(true);
  }

  clearCoverWait() {
    if (!this.coverWait) return;
    window.removeEventListener('lsplayer:covered', this.coverWait);
    window.removeEventListener('lsplayer:state', this.coverWait);
    this.coverWait = null;
  }

  setTransparent(on: boolean): void {
    if (on && this.onClear) this.onClear(true);
    const els: HTMLElement[] = [];
    for (let c: HTMLElement | null = this.container; c; c = c.parentElement) els.push(c);
    els.push(document.body, document.documentElement);
    els.forEach((el) => { el.style.background = on ? 'transparent' : ''; });
    this.transparent = on;
    this.hole.keep = els;
    this.syncPage();
    if (!on && this.onClear) this.onClear(false);
  }

  setMini(rect: Rect | null): void {
    this.miniRect = rect ? { ...rect } : null;
    this.syncPage();
  }

  syncPage() {
    const mini = this.transparent && this.miniRect;
    this.hole.apply(mini ? this.miniRect : null);
    this.sendMargins(mini ? mpvMargins(this.miniRect as Rect, { width: window.innerWidth, height: window.innerHeight }) : { ...ZERO_MARGINS });
  }

  sendMargins(m: MpvMargins): void {
    if (sameMargins(this.margins, m)) return;
    this.margins = m;
    marginProps(m).forEach(([name, value]) => this.ipc.send('mpv-set-prop', [name, value]));
  }

  isAndroidHost(): boolean {
    return this.ipc.kind === 'android' || this.ipc.info?.platform === 'android';
  }

  sendLoadOptions(opts: { backend: ShellBackend | string; alang?: string; slang?: string }, isAndroid: boolean): void {
    this.setBackend(opts.backend);
    mpvBufferProps(getBufferLevel()).forEach(([name, value]) => this.ipc.send('mpv-set-prop', [name, value]));
    if (isAndroid && opts.alang) this.ipc.send('mpv-set-prop', ['alang', opts.alang]);
    if (isAndroid && opts.slang) this.ipc.send('mpv-set-prop', ['slang', opts.slang]);
    this.setNight(nightStored());
  }

  async load({ url, startAt, backend = 'mpv', alang, slang }: { url: string; startAt?: number | null; backend?: ShellBackend | string; alang?: string; slang?: string }): Promise<void> {
    this.live = true;
    this.loaded = false;
    Object.assign(this.p, { 'time-pos': startAt || 0, duration: 0, seeking: false, 'paused-for-cache': false, 'video-params': null });
    this.frameShown = false;
    this.frameTimer?.(); this.frameTimer = null;
    this.clearCoverWait();
    if (this.transparent) { this.container.classList.remove('is-video'); this.setTransparent(false); }
    this.ipc.send('mpv-command', ['stop']);
    const isAndroid = this.isAndroidHost();
    if (!this.version && !isAndroid) await new Promise((r) => setTimeout(r, 400));
    this.sendLoadOptions({ backend, alang, slang }, isAndroid);
    const newSyntax = isAndroid || mpvVersionAtLeast(this.version || '0.0', '0.39');
    this.ipc.send('mpv-command', ['loadfile', ...loadfileArgs(url, startAt || 0, newSyntax)]);
    this.ipc.send('mpv-set-prop', ['sid', 'no']);
    this.ipc.send('mpv-set-prop', ['secondary-sid', 'no']);
    this.ipc.send('mpv-set-prop', ['pause', false]);
    this.ipc.send('mpv-set-prop', ['mute', 'no']);
  }

  setBackend(backend: ShellBackend | string): void {
    if (!shellHasLibvlc()) return;
    if (backend !== 'libvlc' && !this.backendFixed) return;
    this.backendFixed = true;
    this.ipc.send('player-set-backend', { backend });
  }

  destroy() {
    this.live = false;
    this.clearCoverWait();
    this.frameTimer?.(); this.frameTimer = null;
    this.ipc.send('mpv-command', ['stop']);
    this.container.classList.remove('is-video');
    this.setTransparent(false);
  }

  play() { this.ipc.send('mpv-set-prop', ['pause', false]); }
  pause() { this.ipc.send('mpv-set-prop', ['pause', true]); }
  seek(t: number): void { this.p['time-pos'] = Math.max(0, t); this.ipc.send('mpv-set-prop', ['time-pos', Math.max(0, t)]); }
  setVolume(v: number): void { this.ipc.send('mpv-set-prop', ['mute', 'no']); this.ipc.send('mpv-set-prop', ['volume', Math.round(v * 100)]); this.p.mute = false; this.p.volume = Math.round(v * 100); this.emit('state'); }
  setMuted(m: boolean): void { this.ipc.send('mpv-set-prop', ['mute', m ? 'yes' : 'no']); this.p.mute = !!m; this.emit('state'); }
  setRate(r: number): void { this.ipc.send('mpv-set-prop', ['speed', r]); }
  setNight(on: boolean): Promise<string> { this.night = !!on; this.ipc.send('mpv-set-prop', ['af', mpvNightAf(this.night)]); return Promise.resolve(this.nightState()); }
  nightState(): 'on' | 'off' { return this.night ? 'on' : 'off'; }

  state() {
    const p = this.p;
    const cache = p['demuxer-cache-time'] > 0 ? p['demuxer-cache-time'] : 0;
    return {
      time: p['time-pos'] || 0,
      duration: p.duration || 0,
      paused: !!p.pause,
      ended: false,
      seeking: !!p.seeking,
      buffering: !!p['paused-for-cache'],
      waitingFrame: this.waitingFrame(),
      buffered: cache ? [[0, cache]] as number[][] : [],
      cacheTime: cache,
      volume: (p.volume || 0) / 100,
      muted: p.mute === true || p.mute === 'yes' || p.mute === 1,
      rate: p.speed || 1,
      pip: false,
    };
  }

  audioTracks() { return mpvAudioTracks(this.p['track-list'] || []); }
  setAudioTrack(id: string | number): void { this.ipc.send('mpv-set-prop', ['aid', Number(id)]); }
  subtitleTracks() { return mpvSubtitleTracks(this.p['track-list'] || []); }
  setSubtitleTrack(id: string | number | null): void { this.ipc.send('mpv-set-prop', ['sid', id === null ? 'no' : Number(id)]); }
  supportsSecondary() { return true; }
  setSecondarySubtitleTrack(id: string | number | null): void { this.ipc.send('mpv-set-prop', ['secondary-sid', id === null ? 'no' : Number(id)]); }
  nativeCues(): Array<{ start: number; end: number; text: string }> { return []; }
  supportsPip() { return true; }
  togglePip() { return Promise.resolve(); }
}

const NATIVE_INTENT_MS = 2000;
const NATIVE_INTERP_MAX_MS = 1000;

export class NativeEngine extends Emitter {
  kind = 'native';
  plugin: LaststreamPlayerPlugin;
  clock: () => number;
  p: NativeState;
  audio: NativeTrack[] = [];
  subs: NativeTrack[] = [];
  loaded = false;
  live = false;
  closeTimer: ReturnType<typeof setTimeout> | null = null;
  intent: { paused: boolean; until: number } | null = null;
  loadId = Math.floor(Math.random() * 1e6);
  night?: boolean;
  constructor(plugin: LaststreamPlayerPlugin, clock = () => Date.now()) {
    super();
    this.plugin = plugin;
    this.clock = clock;
    this.p = { time: 0, at: clock(), duration: 0, paused: false, buffering: true, rate: 1 };
    const listen = plugin as unknown as NativeListen;
    const on = (ev: string, fn: (d: NativeData) => void) => { listen.addListener(ev, (d) => { if (this.live) fn(d || {}); }).catch(() => {}); };
    const media = (ev: string, fn: (d: NativeData) => void) => on(ev, (d) => { if (typeof d.loadId !== 'number' || d.loadId === this.loadId) fn(d); });
    media('state', (d) => { this.setState(d); this.emit('state'); });
    media('progress', (d) => { this.setState(d); this.emit('state'); });
    media('tracks', (d) => { this.audio = d.audio || []; this.subs = d.subs || []; this.emit('tracks'); });
    media('ended', (d) => { this.setState(d); this.emit('ended'); });
    media('error', (d) => this.emit('error', new Error('native:' + (d.code || 'inconnue'))));
    listen.addListener('closed', (d) => { this.intent = null; this.setState({ ...d, paused: true }); this.emit('closed', d); }).catch(() => {});
    on('selectSource', (d) => this.emit('selectSource', d));
    on('selectEpisode', (d) => this.emit('selectEpisode', d));
    on('loadSeason', (d) => this.emit('loadSeason', d));
    on('nextEpisode', () => this.emit('next'));
    on('trackChanged', (d) => this.emit('trackChanged', d));
    listen.addListener('miniChanged', (d) => this.emit('mini', !!(d && d.mini))).catch(() => {});
    on('openParty', () => this.emit('openParty'));
    on('openFriends', () => this.emit('openFriends'));
    on('react', (d) => this.emit('react', d));
    on('reply', (d) => this.emit('reply', d));
    on('replyText', (d) => this.emit('replyText', d));
    on('socialError', (d) => this.emit('socialError', d));
    on('nightMode', (d) => { if (d && typeof d.enabled === 'boolean') { this.night = d.enabled; storeNight(d.enabled); } });
    on('whoFrame', (d) => this.emit('whoFrame', d));
    on('whoPerson', (d) => this.emit('whoPerson', d));
    on('whoCast', () => this.emit('whoCast'));
    on('karaokeWord', (d) => this.emit('karaokeWord', d));
    on('karaokeAdd', (d) => this.emit('karaokeAdd', d));
  }

  setState(d: NativeData): void {
    const p = this.p;
    const now = this.clock();
    this.rebase(now);
    if (typeof d.position === 'number') p.time = d.position;
    if (typeof d.duration === 'number' && d.duration > 0) p.duration = d.duration;
    if (typeof d.paused === 'boolean') this.applyPaused(d.paused, now);
    if (typeof d.buffering === 'boolean') p.buffering = d.buffering;
    if (typeof d.rate === 'number') p.rate = d.rate;
    if (typeof d.suspended === 'boolean') p.suspended = d.suspended;
    if (!this.loaded && p.duration > 0 && p.time > 0) { this.loaded = true; this.emit('ready'); }
  }

  applyPaused(paused: boolean, now: number): void {
    const it = this.intent;
    this.intent = null;
    if (it && now < it.until && paused !== it.paused) { this.intent = it; return; }
    this.p.paused = paused;
  }

  positionAt(now: number): number {
    const p = this.p;
    if (p.paused || p.buffering || !this.loaded || !this.live) return p.time;
    const t = Math.max(0, p.time + (Math.min(now - p.at, NATIVE_INTERP_MAX_MS) / 1000) * (p.rate || 1));
    return p.duration > 0 ? Math.min(t, p.duration) : t;
  }

  rebase(now: number): void {
    this.p.time = this.positionAt(now);
    this.p.at = now;
  }

  async load({ url, startAt, open }: { url: string; startAt?: number | null; open: Omit<NativeOpenOptions, 'url' | 'startPosition' | 'loadId' | 'nightMode'> }): Promise<void> {
    clearTimeout(this.closeTimer as ReturnType<typeof setTimeout>);
    this.live = true;
    this.loaded = false;
    this.intent = null;
    this.p = { time: startAt || 0, at: this.clock(), duration: 0, paused: false, buffering: true, rate: 1 };
    this.audio = [];
    this.subs = [];
    this.loadId += 1;
    this.night = nightStored();
    await this.plugin.open({ ...open, url, startPosition: startAt || 0, loadId: this.loadId, nightMode: this.night });
  }

  destroy() {
    this.live = false;
    clearTimeout(this.closeTimer as ReturnType<typeof setTimeout>);
    this.closeTimer = setTimeout(() => { this.plugin.close().catch(() => {}); }, 700);
  }

  detach() {
    this.live = false;
    clearTimeout(this.closeTimer as ReturnType<typeof setTimeout>);
  }

  closeNow() {
    this.live = false;
    clearTimeout(this.closeTimer as ReturnType<typeof setTimeout>);
    this.plugin.close().catch(() => {});
  }

  isMini(): Promise<boolean> { return this.plugin.getState().then((st) => !!(st && st.mini), () => false); }

  minimize(): Promise<boolean> { return this.plugin.minimize().then((r) => !!(r && r.mini), () => false); }
  expand(): Promise<boolean> { return this.plugin.expand().then((r) => !!(r && r.mini), () => false); }

  play() { this.command(false); this.plugin.play().catch(() => {}); }
  pause() { this.command(true); this.plugin.pause().catch(() => {}); }
  command(paused: boolean): void {
    const now = this.clock();
    this.rebase(now);
    this.p.paused = paused;
    this.intent = { paused, until: now + NATIVE_INTENT_MS };
  }
  seek(t: number): void { this.p.time = Math.max(0, t); this.p.at = this.clock(); this.plugin.seek({ position: Math.max(0, t) }).catch(() => {}); }
  setVolume() {}
  setMuted() {}
  setRate(r: number): void { this.plugin.setRate({ rate: r }).catch(() => {}); }
  setNight(on: boolean): Promise<string> { this.night = !!on; this.optional('setNightMode', { enabled: this.night }); return Promise.resolve(this.nightState()); }
  nightState(): 'on' | 'off' { return this.night ? 'on' : 'off'; }

  state() {
    const p = this.p;
    return { time: this.positionAt(this.clock()), duration: p.duration, paused: p.paused, ended: false, seeking: false, buffering: p.buffering, buffered: [], cacheTime: null, volume: 1, muted: false, rate: p.rate, pip: false, suspended: !!p.suspended };
  }

  audioTracks() { return nativeAudioTracks(this.audio); }
  setAudioTrack(id: string | number): void { this.plugin.setAudioTrack({ id: Number(id) }).catch(() => {}); }
  subtitleTracks() { return nativeSubtitleTracks(this.subs); }
  setSubtitleTrack(id: string | number | null): void { this.plugin.setSubtitleTrack({ id: id === null ? -1 : Number(id) }).catch(() => {}); }
  addSubtitles(list: NonNullable<NativeOpenOptions['subtitles']>): void { if (list.length) this.plugin.addSubtitles({ subtitles: list }).catch(() => {}); }
  update(patch: Parameters<LaststreamPlayerPlugin['update']>[0]): void { this.plugin.update(patch).catch(() => {}); }
  setSocial(s: unknown): void { this.optional('setSocial', s); }
  whoResult(r: unknown): void { this.optional('whoResult', r); }
  setWho(enabled: boolean): void { this.optional('setWho', { enabled }); }
  setNotes(notes: unknown): void { this.optional('setNotes', { notes }); }
  setKaraoke(o: unknown): void { this.optional('setKaraoke', o); }
  karaokeWordInfo(o: unknown): void { this.optional('karaokeWordInfo', o); }
  setSubtitleDelay(ms: number): void { this.optional('setSubtitleDelay', { ms: Math.round(ms) }); }
  pushMessage(m: unknown): void { this.optional('pushMessage', m); }
  optional(name: string, arg: unknown): void {
    try {
      const fn = (this.plugin as unknown as Record<string, unknown>)[name];
      if (typeof fn === 'function') Promise.resolve(fn.call(this.plugin, arg)).catch(() => {});
    } catch (_) {}
  }
  nativeCues(): Array<{ start: number; end: number; text: string }> { return []; }
  supportsSecondary() { return false; }
  supportsPip() { return false; }
  togglePip() { return Promise.resolve(); }
}
