/*
 * Moteur de secours du lecteur web (LAST-1755) : AVPlayer de libmedia (démultiplexage et décodage FFmpeg en WebAssembly, rendu
 * WebGL / WebGPU, WebCodecs quand le navigateur l'offre). Il lit dans le navigateur ce que `<video>` refuse (MKV, HEVC, AC3, DTS…)
 * quand le serveur de streaming n'est pas là pour transcoder. Chargé seulement à son premier usage : rien au démarrage de l'app.
 * Les décodeurs WebAssembly viennent du CDN de libmedia (jsDelivr, gratuit), un par codec, à la demande.
 * Même interface que HtmlEngine pour la session ; l'interface du lecteur (sous-titres, IA, karaoké…) reste celle du web.
 */
import { Emitter } from './engines.js';
import { audioTrackLabel, trackLang } from './tracks';
import type AVPlayer from '@libmedia/avplayer';

/** Image extraite de la surface : même forme que grabMpvFrame. */
export interface AvFrame { width: number; height: number; rgba: Uint8ClampedArray }

const MEDIA_AUDIO = 1; // AVMediaType.AVMEDIA_TYPE_AUDIO
const ms = (v: bigint | number | null | undefined): number => Number(v || 0) / 1000;

/**
 * Conteneur reconnu à ses premiers octets, pour AVPlayer qui choisit sinon le démultiplexeur d'après l'extension de l'URL :
 * un lien de débrideur sans extension, ou un MKV servi sous un nom en .mp4, n'ouvrirait pas (recette LAST-1755).
 */
export function extFromBytes(b: Uint8Array | null | undefined): string | undefined {
  if (!b || b.length < 4) return undefined;
  const at = (i: number, s: string): boolean => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'mkv';
  if (b.length >= 8 && at(4, 'ftyp')) return 'mp4';
  if (at(0, 'FLV')) return 'flv';
  if (at(0, 'OggS')) return 'ogg';
  if (at(0, 'RIFF') && b.length >= 12 && at(8, 'AVI ')) return 'avi';
  if (b[0] === 0x47 && (b.length < 189 || b[188] === 0x47)) return 'ts';
  return undefined;
}

/** Premiers octets du fichier (requête partielle, 4 s au plus) ; undefined si le serveur ne répond pas. */
async function sniffExt(url: unknown): Promise<string | undefined> {
  if (typeof url !== 'string' || !/^https?:/i.test(url)) return undefined;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 4000);
  try {
    const r = await fetch(url, { headers: { Range: 'bytes=0-255' }, signal: ctl.signal });
    if (!r.ok || !r.body) return undefined;
    const reader = r.body.getReader();
    const { value } = await reader.read();
    reader.cancel().catch(() => undefined);
    return extFromBytes(value);
  } catch (_) {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

let lib: Promise<typeof AVPlayer> | null = null;
function loadLib(): Promise<typeof AVPlayer> {
  if (!lib) {
    lib = import('@libmedia/avplayer').then((m) => m.default);
    lib.catch(() => { lib = null; });
  }
  return lib;
}

export class AvEngine extends Emitter {
  readonly kind = 'av' as const;
  box: HTMLDivElement;
  player: AVPlayer | null;
  time: number;
  duration: number;
  paused: boolean;
  ended: boolean;
  seeking: boolean;
  buffering: boolean;
  volume: number;
  muted: boolean;
  rate: number;
  live: boolean;
  audioSel: number;

  /** `anchor` : l'élément `<video>` du lecteur ; la surface d'AVPlayer prend sa place (mêmes classes, même calque). */
  constructor(anchor: Element) {
    super();
    this.box = document.createElement('div');
    this.box.className = 'lp-video lp-av';
    this.box.hidden = true;
    anchor.after(this.box);
    this.player = null;
    this.time = 0;
    this.duration = 0;
    this.paused = true;
    this.ended = false;
    this.seeking = false;
    this.buffering = false;
    this.volume = 1;
    this.muted = false;
    this.rate = 1;
    this.live = false;
    this.audioSel = -1;
  }

  /** Surface affichée : canvas d'AVPlayer (rendu WebGL / WebGPU), ou sa balise <video> quand il passe par MSE. Lisible par drawImage. */
  surface(): HTMLVideoElement | HTMLCanvasElement | null {
    return this.box.querySelector('video') || this.box.querySelector('canvas');
  }

  /**
   * Image affichée, `maxW` pixels de large au plus : { width, height, rgba }, comme grabMpvFrame (Qui est à l'écran, floutage,
   * chapitres). Rejette tant qu'aucune image n'est rendue.
   */
  async grabFrame(maxW = 1280): Promise<AvFrame> {
    const s = this.surface();
    const w0 = s instanceof HTMLVideoElement ? s.videoWidth : s ? s.width : 0;
    const h0 = s instanceof HTMLVideoElement ? s.videoHeight : s ? s.height : 0;
    if (!s || !w0 || !h0) throw new Error('no-frame');
    const k = Math.min(1, maxW / w0);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w0 * k));
    c.height = Math.max(1, Math.round(h0 * k));
    const g = c.getContext('2d', { willReadFrequently: true });
    if (!g) throw new Error('no-canvas');
    g.drawImage(s, 0, 0, c.width, c.height);
    return { width: c.width, height: c.height, rgba: g.getImageData(0, 0, c.width, c.height).data };
  }

  async load({ url, startAt }: { url: string; startAt?: number }): Promise<void> {
    await this.teardown();
    this.live = true;
    this.box.hidden = false;
    this.time = startAt || 0;
    this.duration = 0;
    this.ended = false;
    this.buffering = true;
    const [AVPlayer, ext] = await Promise.all([loadLib(), sniffExt(url)]);
    const pl = new AVPlayer({ container: this.box, enableHardware: true, enableWebCodecs: true, enableWorker: true, loop: false });
    this.player = pl;
    const alive = () => this.live && this.player === pl;
    pl.on('time', (pts) => { if (!alive()) return; this.time = ms(pts); this.emit('state'); });
    pl.on('played', () => { if (alive()) { this.paused = false; this.buffering = false; this.emit('state'); } });
    pl.on('paused', () => { if (alive()) { this.paused = true; this.emit('state'); } });
    pl.on('seeking', () => { if (alive()) { this.seeking = true; this.emit('state'); } });
    pl.on('seeked', () => { if (alive()) { this.seeking = false; this.emit('state'); } });
    pl.on('loading', () => { if (alive()) { this.buffering = true; this.emit('state'); } });
    pl.on('ended', () => { if (alive()) { this.ended = true; this.paused = true; this.emit('state'); this.emit('ended'); } });
    pl.on('error', (e: { message?: string } | null) => { if (alive()) this.emit('error', new Error('av:' + ((e && e.message) || 'erreur'))); });
    pl.on('changed', () => { if (alive()) this.emit('tracks'); });
    pl.on('firstVideoRendered', () => { if (alive()) { this.buffering = false; this.emit('state'); } });
    await pl.load(url, ext ? { ext } : undefined);
    if (!alive()) return;
    this.duration = ms(pl.getDuration());
    this.audioSel = pl.getSelectedAudioStreamId();
    pl.setVolume(this.muted ? 0 : this.volume);
    if (startAt && startAt > 0) await pl.seek(BigInt(Math.round(startAt * 1000)));
    await pl.play();
    if (!alive()) return;
    this.paused = false;
    this.emit('tracks');
    this.emit('ready');
    this.emit('state');
  }

  async teardown(): Promise<void> {
    const pl = this.player;
    this.player = null;
    this.live = false;
    if (pl) { try { await pl.destroy(); } catch (_) { /* déjà arrêté */ } }
  }

  destroy(): void {
    void this.teardown();
    this.box.hidden = true;
  }

  play(): Promise<void> { this.paused = false; this.emit('state'); return this.player ? this.player.play().catch(() => undefined) : Promise.resolve(); }
  pause(): void { this.paused = true; this.emit('state'); if (this.player) this.player.pause().catch(() => undefined); }
  seek(t: number): void {
    this.time = Math.max(0, t);
    this.ended = false;
    if (this.player) this.player.seek(BigInt(Math.round(this.time * 1000))).catch(() => undefined);
  }
  setVolume(v: number): void { this.volume = Math.min(1, Math.max(0, v)); if (this.player && !this.muted) this.player.setVolume(this.volume); this.emit('state'); }
  setMuted(m: boolean): void { this.muted = !!m; if (this.player) this.player.setVolume(this.muted ? 0 : this.volume); this.emit('state'); }
  setRate(r: number): void { this.rate = r; if (this.player) this.player.setPlaybackRate(r); this.emit('state'); }

  state() {
    const t = this.time;
    return {
      time: t,
      cacheTime: 0,
      duration: this.duration,
      paused: this.paused,
      ended: this.ended,
      seeking: this.seeking,
      buffering: this.buffering && !this.paused,
      soundWait: false,
      buffered: [],
      volume: this.volume,
      muted: this.muted,
      rate: this.rate,
      pip: false,
    };
  }

  /** Pistes audio du fichier (flux du conteneur). */
  audioTracks() {
    const ctx = this.player && this.player.getFormatContext && this.player.getFormatContext();
    const streams = (ctx && ctx.streams) || [];
    return streams.filter((s) => s.codecpar && s.codecpar.codecType === MEDIA_AUDIO).map((s) => {
      const md = s.metadata || {};
      const lang = trackLang(md.language || md.lang, md.title);
      const ch = (s.codecpar.chLayout && s.codecpar.chLayout.nbChannels) || 0;
      return { id: String(s.id), title: md.title || '', lang, codec: '', channels: ch, selected: s.id === this.audioSel, label: audioTrackLabel({ lang, title: md.title, channels: ch }) };
    });
  }

  setAudioTrack(id: string | number): boolean {
    if (!this.player) return false;
    this.audioSel = Number(id);
    this.player.selectAudio(this.audioSel).catch(() => undefined);
    this.emit('tracks');
    return true;
  }

  subtitleTracks(): never[] { return []; }
  setSubtitleTrack(): void {}
  nativeCues(): never[] { return []; }
  supportsSecondary(): boolean { return false; }
  supportsPip(): boolean { return false; }
  togglePip(): Promise<void> { return Promise.resolve(); }
  nightState(): 'unavailable' { return 'unavailable'; }
  setNight(): Promise<'unavailable'> { return Promise.resolve('unavailable'); }
}
