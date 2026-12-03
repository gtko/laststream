/*
 * Moteur de secours du lecteur web (LAST-1755) : AVPlayer de libmedia (démultiplexage et décodage FFmpeg en WebAssembly, rendu
 * WebGL / WebGPU, WebCodecs quand le navigateur l'offre). Il lit dans le navigateur ce que `<video>` refuse (MKV, HEVC, AC3, DTS…)
 * quand le serveur de streaming n'est pas là pour transcoder. Chargé seulement à son premier usage : rien au démarrage de l'app.
 * Les décodeurs WebAssembly viennent du CDN de libmedia (jsDelivr, gratuit), un par codec, à la demande.
 * Même interface que HtmlEngine pour la session ; l'interface du lecteur (sous-titres, IA, karaoké…) reste celle du web.
 */
import { Emitter } from './engines.js';
import { audioTrackLabel, trackLang } from './tracks';

const MEDIA_AUDIO = 1; // AVMediaType.AVMEDIA_TYPE_AUDIO
const ms = (v) => Number(v || 0) / 1000;

let lib = null;
function loadLib() {
  if (!lib) {
    lib = import('@libmedia/avplayer').then((m) => m.default);
    lib.catch(() => { lib = null; });
  }
  return lib;
}

export class AvEngine extends Emitter {
  /** `anchor` : l'élément `<video>` du lecteur ; la surface d'AVPlayer prend sa place (mêmes classes, même calque). */
  constructor(anchor) {
    super();
    this.kind = 'av';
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

  async load({ url, startAt }) {
    await this.teardown();
    this.live = true;
    this.box.hidden = false;
    this.time = startAt || 0;
    this.duration = 0;
    this.ended = false;
    this.buffering = true;
    const AVPlayer = await loadLib();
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
    pl.on('error', (e) => { if (alive()) this.emit('error', new Error('av:' + ((e && e.message) || 'erreur'))); });
    pl.on('changed', () => { if (alive()) this.emit('tracks'); });
    pl.on('firstVideoRendered', () => { if (alive()) { this.buffering = false; this.emit('state'); } });
    await pl.load(url);
    if (!alive()) return;
    this.duration = ms(pl.getDuration());
    this.audioSel = pl.getSelectedAudioStreamId();
    pl.setVolume(this.muted ? 0 : this.volume);
    if (startAt > 0) await pl.seek(BigInt(Math.round(startAt * 1000)));
    await pl.play();
    if (!alive()) return;
    this.paused = false;
    this.emit('tracks');
    this.emit('ready');
    this.emit('state');
  }

  async teardown() {
    const pl = this.player;
    this.player = null;
    this.live = false;
    if (pl) { try { await pl.destroy(); } catch (_) { /* déjà arrêté */ } }
  }

  destroy() {
    void this.teardown();
    this.box.hidden = true;
  }

  play() { this.paused = false; this.emit('state'); return this.player ? this.player.play().catch(() => undefined) : Promise.resolve(); }
  pause() { this.paused = true; this.emit('state'); if (this.player) this.player.pause().catch(() => undefined); }
  seek(t) {
    this.time = Math.max(0, t);
    this.ended = false;
    if (this.player) this.player.seek(BigInt(Math.round(this.time * 1000))).catch(() => undefined);
  }
  setVolume(v) { this.volume = Math.min(1, Math.max(0, v)); if (this.player && !this.muted) this.player.setVolume(this.volume); this.emit('state'); }
  setMuted(m) { this.muted = !!m; if (this.player) this.player.setVolume(this.muted ? 0 : this.volume); this.emit('state'); }
  setRate(r) { this.rate = r; if (this.player) this.player.setPlaybackRate(r); this.emit('state'); }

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

  setAudioTrack(id) {
    if (!this.player) return false;
    this.audioSel = Number(id);
    this.player.selectAudio(this.audioSel).catch(() => undefined);
    this.emit('tracks');
    return true;
  }

  subtitleTracks() { return []; }
  setSubtitleTrack() {}
  nativeCues() { return []; }
  supportsSecondary() { return false; }
  supportsPip() { return false; }
  togglePip() { return Promise.resolve(); }
  nightState() { return 'unavailable'; }
  setNight() { return Promise.resolve('unavailable'); }
}
