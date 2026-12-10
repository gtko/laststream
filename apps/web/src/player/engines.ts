/* Moteurs de lecture : HTML5 (direct ou HLS via hls.js), mpv (coque Windows) et lecteur natif Android (libVLC). Même interface pour les deux :
 *   on(event, fn), load({ url, hls, startAt }), play(), pause(), seek(s), setVolume(0..1), setMuted(b), setRate(r),
 *   state(), audioTracks(), setAudioTrack(id), subtitleTracks(), setSubtitleTrack(id|null), nativeCues(), destroy()
 * Événements : state, ended, error, tracks, ready, buffering. */
import { audioTrackLabel, langName, trackLang } from './tracks';
import { nativeAudioTracks, nativeSubtitleTracks } from './native';
import { loadfileArgs, mpvAudioTracks, mpvSubtitleTracks, mpvVersionAtLeast, shellHasLibvlc } from './shell';
import { marginProps, mpvMargins, sameMargins, ZERO_MARGINS } from './mini';
import { isFull } from './playerState';
import { PageHole } from './minihole';
import { getBufferLevel, hlsBuffer, mpvBufferProps } from './bufferLevel';
import { t as tr } from '../i18n';
import { mediaGraphOf, mpvNightAf, nightStored, routableSource, storeNight } from './nightPref';
import type Hls from 'hls.js';
import type { LaststreamPlayerPlugin, NativeOpenOptions, NativeTrack } from './native';
import type { MpvMargins, Rect } from './mini';
import type { MpvTrack, ShellBackend, ShellTransport } from './shell';
import type { PictureProfile } from './picture';
import type { PictureLayer } from './picture/glPicture';
import type { WebAudioFallback } from './webaudio/engine';
import type { AudioTrack, SubtitleTrack } from './tracks';

/** Piste audio d'un `<video>` (Safari) : absente des types du DOM. */
interface VideoAudioTrack { language: string; label: string; enabled: boolean }
/** `<video>` avec sa liste de pistes audio, quand le navigateur l'expose. */
type VideoWithTracks = HTMLVideoElement & { audioTracks?: ArrayLike<VideoAudioTrack> & { addEventListener?(ev: string, fn: () => void): void } };

/** Liaison avec la coque vue par mpv : envoi et écoute ; `info` absent des fausses coques de test. */
type MpvIpc = Pick<ShellTransport, 'send' | 'on'> & Partial<Pick<ShellTransport, 'info'>>;
/** Écouteur d'évènement d'un moteur : chaque évènement a ses propres arguments. */
type Listener = (...a: never[]) => unknown;
/** Message de la coque (propriété observée, évènement de fin, première image). */
type ShellArgs = { name?: string; data?: unknown; error?: { message?: string } | string; reason?: string; loadId?: unknown; ready?: boolean } | null | undefined;
/** Propriétés observées de mpv (noms de mpv), plus celles posées par la page. */
interface MpvProps { 'time-pos': number; duration: number; pause: boolean; volume: number; mute: boolean | string | number; speed: number; 'paused-for-cache': boolean; seeking: boolean; 'demuxer-cache-time': number; 'track-list': MpvTrack[]; aid: number | null; sid: number | null; 'video-params'?: unknown; [name: string]: unknown }
/** Données d'un évènement du lecteur natif (champs selon l'évènement ; `loadId` absent d'un APK ancien). */
interface NativeData { loadId?: unknown; position?: unknown; duration?: unknown; paused?: unknown; buffering?: unknown; rate?: unknown; suspended?: unknown; audio?: NativeTrack[]; subs?: NativeTrack[]; code?: string; mini?: boolean; enabled?: unknown; [k: string]: unknown }
/** Plugin natif vu par ses écouteurs : tous les évènements, avec ou sans `loadId`. */
interface NativeListen { addListener(ev: string, fn: (d: NativeData | undefined) => void): Promise<unknown> }
/** État relayé par le natif, interpolé entre deux évènements. */
interface NativeState { time: number; at: number; duration: number; paused: boolean; buffering: boolean; rate: number; suspended?: boolean }

export class Emitter {
  ls: Map<string, Listener[]>;
  constructor() { this.ls = new Map(); }
  on(ev: string, fn: Listener): this { this.ls.set(ev, [...(this.ls.get(ev) || []), fn]); return this; }
  emit(ev: string, ...a: unknown[]): void { (this.ls.get(ev) || []).forEach((fn) => { try { (fn as (...x: unknown[]) => unknown)(...a); } catch (_) { /* un écouteur ne casse pas le moteur */ } }); }
}

/** `play()` renvoie une promesse refusée si l'autoplay est bloqué ; absente ou muette dans certains environnements. */
function safePlay(v: HTMLMediaElement): Promise<void> {
  try {
    const r = v.play();
    if (r && typeof r.catch === 'function') return r.catch(() => {});
  } catch (_) { /* ignoré */ }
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
  kind: string;
  video: HTMLVideoElement;
  hls: Hls | null;
  pendingStart: number;
  hlsSubIndex: number;
  audio: WebAudioFallback | null;
  net: number;
  media: number;
  night: boolean;
  nightNow: string;
  corsTry: { url: string; startAt: number } | null;
  picture: PictureProfile | null;
  pictureNow: string;
  pic: PictureLayer | null;
  pictureSync: (() => void) | null;
  constructor(video: HTMLVideoElement) {
    super();
    this.kind = 'html';
    this.video = video;
    this.hls = null;
    this.pendingStart = 0;
    this.hlsSubIndex = -1;
    /** Moteur audio de repli (web, voir ./webaudio) : joue le son à la place de la piste native, muette. */
    this.audio = null;
    this.net = 0;
    this.media = 0;
    /** Mode nuit voulu, et état réel : 'on', 'off' ou 'unavailable' (son de cette source hors de portée de Web Audio). */
    this.night = false;
    this.nightNow = 'off';
    /** Chargement direct en CORS sur un élément déjà relié à Web Audio (sinon le navigateur le rendrait muet). */
    this.corsTry = null;
    /** Image améliorée (LAST-1726, réglée par ./sessionPicture) : profil voulu ('anime', 'film' ou null), état réel, calque
     * WebGL2 et resynchronisation à chaque nouvelle source. */
    this.picture = null;
    this.pictureNow = 'off';
    this.pic = null;
    this.pictureSync = null;
    VIDEO_EVENTS.forEach((e) => video.addEventListener(e, () => this.emit('state')));
    video.addEventListener('ended', () => this.emit('ended'));
    video.addEventListener('error', () => {
      if (!video.getAttribute('src') && !this.hls) return; // vidage volontaire de l'élément
      if (this.corsTry && this.retryWithoutCors()) return;
      this.emit('error', new Error('media-error:' + (video.error ? video.error.code : '?')));
    });
    video.addEventListener('loadedmetadata', () => { this.corsTry = null; void this.syncNight(); if (this.pictureSync) this.pictureSync(); });
    video.addEventListener('loadedmetadata', () => {
      if (this.pendingStart > 0 && !this.hls) { try { video.currentTime = this.pendingStart; } catch (_) { /* ignoré */ } }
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
    this.nightNow = this.night ? 'unavailable' : 'off'; // confirmé à l'arrivée des métadonnées (syncNight)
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
        // Le chargement ne démarre qu'après le choix de la piste audio : sinon la piste par défaut du fichier (souvent la VO)
        // est transcodée pour rien avant de basculer.
        autoStartLoad: false,
      } as ConstructorParameters<typeof Hls>[0]);
      this.hls = h;
      h.on(H.Events.MANIFEST_PARSED, () => {
        this.emit('tracks'); // la session choisit la piste audio (`hls.audioTrack`) avant la première requête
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

  /**
   * Un élément relié une fois à Web Audio l'est pour toujours, et le navigateur coupe le son d'un média d'une autre origine
   * chargé sans CORS : sur un tel élément, un lien direct d'une autre origine est demandé en CORS (repli sans, voir plus bas).
   */
  setCors(url: string, startAt: number | null | undefined): void {
    const v = this.video;
    this.corsTry = null;
    const base = globalThis.location ? location.href : '';
    // Image améliorée voulue : le navigateur ne laisse lire les pixels d'un média d'une autre origine qu'en CORS.
    if ((mediaGraphOf(v) || this.picture) && !routableSource(url, null, base)) {
      v.crossOrigin = 'anonymous';
      this.corsTry = { url, startAt: startAt || 0 };
    } else {
      v.removeAttribute('crossorigin');
    }
  }

  /** La source refuse le CORS : relance sans. Le son de l'élément reste coupé par le navigateur, la page le signale. */
  retryWithoutCors() {
    const t = this.corsTry;
    const v = this.video;
    this.corsTry = null;
    if (!t || v.readyState > 0) return false;
    v.removeAttribute('crossorigin');
    this.pendingStart = t.startAt;
    v.src = t.url;
    safePlay(v);
    if (this.picture) this.pictureNow = 'unavailable';
    // Sans graphe Web Audio (seule l'image le demandait), le son n'est pas touché : rien à signaler.
    if (!mediaGraphOf(v)) return true;
    this.nightNow = 'unavailable';
    this.emit('notice', { kind: 'cors-silent', message: tr('Cette source refuse le traitement du son : recharge la page pour l’entendre.') });
    return true;
  }

  /** Mode nuit (LAST-1683) : moteur de repli s'il joue le son, sinon graphe Web Audio sur l'élément quand la source s'y prête. */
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
      // Web Audio chargé seulement quand le mode nuit sert (ou a servi sur cet élément).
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

  /** Le son vient du moteur de repli : volume, muet et attente du son passent par lui ; la piste native du `<video>` reste muette. */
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
    try { fb.destroy(); } catch (_) { /* déjà détruit */ }
    this.video.muted = muted;
    this.emit('state');
  }

  teardown() {
    this.detachAudio();
    if (this.hls) { try { this.hls.destroy(); } catch (_) { /* déjà détruit */ } this.hls = null; }
    this.hlsSubIndex = -1;
  }

  destroy() {
    this.teardown();
    const v = this.video;
    try { v.pause(); } catch (_) { /* ignoré */ }
    v.removeAttribute('src');
    try { v.load(); } catch (_) { /* ignoré */ }
  }

  play() { if (this.audio && this.audio.holding) return Promise.resolve(); return safePlay(this.video); }
  pause() { if (this.audio && this.audio.holding) this.audio.cancelHold(); this.video.pause(); }
  seek(t: number): void { try { this.video.currentTime = Math.max(0, t); } catch (_) { /* pas encore prêt */ } }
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
    // Fin de la plage tamponnée qui contient la position (0 : rien autour) : progression des données pour le chien de garde.
    const hold = ranges.find(([s, e]) => at >= s - 0.3 && at <= e);
    return {
      time: at,
      cacheTime: hold ? hold[1] : 0,
      duration: Number.isFinite(v.duration) ? v.duration : 0,
      // En attente du son, la vidéo est en pause par nous : pour l'utilisateur, la lecture est en cours (et en train de charger).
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
    const hls = this.hls;
    if (hls && hls.audioTracks && hls.audioTracks.length) {
      return hls.audioTracks.map((t, i) => {
        const lang = trackLang(t.lang || (t as { language?: string }).language, t.name);
        const ch = parseInt(t.channels as string, 10) || 0;
        return { id: String(i), title: t.name || '', lang, codec: String(t.audioCodec || '').toLowerCase(), channels: ch, selected: i === hls.audioTrack, label: audioTrackLabel({ lang, title: t.name, codec: t.audioCodec, channels: ch }) };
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

  /** `false` quand la source n'expose aucune liste de pistes audio (le changement de langue n'a alors aucun effet). */
  setAudioTrack(id: string | number): boolean {
    const i = Number(id);
    if (this.hls && this.hls.audioTracks && this.hls.audioTracks.length) { this.hls.audioTrack = i; return true; }
    const al = (this.video as VideoWithTracks).audioTracks;
    if (!al || !al.length) return false;
    for (let k = 0; k < al.length; k++) (al[k] as VideoAudioTrack).enabled = k === i;
    return true;
  }

  /** Sous-titres proposés par le flux HLS (le serveur de streaming les expose en WebVTT). */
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

  /** Cues de la piste hls.js chargée (affichage assuré par notre calque, pas par le navigateur). */
  nativeCues() {
    if (this.hlsSubIndex < 0) return [];
    const tracks = this.video.textTracks;
    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i] as TextTrack;
      if ((t.kind === 'subtitles' || t.kind === 'captions') && t.mode !== 'disabled') {
        if (t.mode === 'showing') t.mode = 'hidden';
        // hls.js ajoute les cues segment par segment, pas forcément dans l'ordre : la recherche dichotomique exige un tri.
        return t.cues ? Array.from(t.cues).map((c) => ({ start: c.startTime, end: c.endTime, text: (c as VTTCue).text })).sort((x, y) => x.start - y.start) : [];
      }
    }
    return [];
  }

  /** Un seul sous-titre natif : le second est affiché par notre calque (cues lues et tracées à part). */
  supportsSecondary() { return false; }
  supportsPip() { return !!document.pictureInPictureEnabled && !this.video.disablePictureInPicture; }
  async togglePip() {
    const v = this.video;
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
    else await v.requestPictureInPicture();
  }
}

/** Coque qui annonce la première image mais ne l'a pas fait : la page devient transparente quand même après ce délai (ms). */
const FRAME_FALLBACK_MS = 10000;

/** mpv piloté par la coque Windows : la fenêtre mpv est sous la page, rendue transparente pendant la lecture. */
export class MpvEngine extends Emitter {
  kind: string;
  ipc: MpvIpc;
  container: HTMLElement;
  backendFixed: boolean;
  p: MpvProps;
  loaded: boolean;
  version: string;
  transparent: boolean;
  coverWait: (() => void) | null;
  frameEvents: boolean;
  frameLoad: number;
  frameShown: boolean;
  frameTimer: ReturnType<typeof setTimeout> | null;
  miniRect: Rect | null;
  margins: MpvMargins;
  hole: PageHole;
  nativeSub: boolean;
  lastEmit: number;
  live?: boolean;
  night?: boolean;
  constructor(ipc: MpvIpc, container: HTMLElement) {
    super();
    this.kind = 'mpv';
    this.ipc = ipc;
    this.container = container;
    this.backendFixed = false; // un player-set-backend a déjà été envoyé : le retour à mpv doit l'être aussi
    this.p = { 'time-pos': 0, duration: 0, pause: false, volume: 100, mute: false, speed: 1, 'paused-for-cache': false, seeking: false, 'demuxer-cache-time': 0, 'track-list': [], aid: null, sid: null };
    this.loaded = false;
    this.version = '';
    this.transparent = false;
    this.coverWait = null; // attente de body.lp-covered avant la première image (showVideo)
    // Première image annoncée par la coque (`mpv-event-video-ready`, LAST-1686). Une coque qui ne l'envoie pas garde l'ancien
    // signal (`video-params`). Voir onVideoReady.
    this.frameEvents = false; // la coque annonce la première image
    this.frameLoad = 0; // numéro du dernier chargement annoncé (ready=false)
    this.frameShown = false; // première image du chargement en cours affichée par mpv
    this.frameTimer = null; // repli si l'annonce ne vient jamais
    this.miniRect = null; // vignette du mini-lecteur (px de la fenêtre) ; null : plein lecteur
    this.margins = { ...ZERO_MARGINS }; // dernières marges envoyées à mpv
    this.hole = new PageHole();
    this.nativeSub = false;
    this.lastEmit = 0;
    // `sub-text` / `secondary-sub-text` : mode apprentissage, la page dessine les deux langues (voir sessionTracks.mpvDual).
    ['time-pos', 'volume', 'pause', 'seeking', 'eof-reached', 'duration', 'track-list', 'paused-for-cache', 'demuxer-cache-time', 'aid', 'sid', 'speed', 'mute', 'mpv-version', 'video-params', 'sub-text', 'secondary-sub-text'].forEach((n) => ipc.send('mpv-observe-prop', n));
    ipc.on('mpv-prop-change', (a) => this.onProp(a as ShellArgs));
    ipc.on('mpv-event-video-ready', (a) => this.onVideoReady(a as ShellArgs));
    ipc.on('mpv-event-ended', (x) => {
      const a = x as ShellArgs;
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
    // La version de mpv arrive juste après l'observation, avant tout chargement : elle fixe la syntaxe de `loadfile`.
    if (a.name === 'mpv-version') this.version = String(a.data || '');
    if (!this.live) return;
    this.p[a.name as string] = a.data;
    // Paramètres vidéo connus : mpv a configuré sa sortie, la page peut devenir transparente (voir showVideo).
    if (a.name === 'video-params' && a.data) this.onVideoParams();
    if (a.name === 'track-list') { this.emit('tracks'); }
    if (a.name === 'aid' || a.name === 'sid') {
      // mpv ne ré-émet pas `track-list` quand la piste change : on aligne les indicateurs `selected` pour que le panneau suive.
      const type = a.name === 'aid' ? 'audio' : 'sub';
      const list = this.p['track-list'];
      if (Array.isArray(list)) this.p['track-list'] = list.map((t: MpvTrack) => (t.type === type ? { ...t, selected: Number(a.data) === t.id } : t));
      this.emit('tracks');
    }
    if (a.name === 'duration' && (a.data as number) > 0 && !this.loaded) { this.loaded = true; this.emit('ready'); }
    const now = Date.now();
    if (a.name !== 'time-pos' || now - this.lastEmit > 250) { this.lastEmit = now; this.emit('state'); }
  }

  /**
   * `mpv-event-video-ready {loadId, ready}` : `ready=false` au début de chaque chargement (et arrêt), `true` à la première image
   * de ce chargement. `video-params` arrive plus tôt, dès que la sortie vidéo est configurée : rendre la page transparente à ce
   * moment laissait voir le bureau derrière la fenêtre (rien n'est encore dessiné), longtemps quand mpv cherche la position de reprise.
   */
  onVideoReady(a: ShellArgs): void {
    if (!a) return;
    this.frameEvents = true;
    const id = Number(a.loadId) || 0;
    if (!a.ready) {
      this.frameLoad = id;
      this.frameShown = false;
      return;
    }
    // Annonce d'un chargement remplacé entre-temps : ignorée.
    if (id !== this.frameLoad || this.frameShown) return;
    this.markFrame();
  }

  /** Paramètres vidéo connus : la page attend encore la première image si la coque l'annonce (repli au bout de FRAME_FALLBACK_MS). */
  onVideoParams() {
    if (!this.frameEvents || this.frameShown) { this.showVideo(); return; }
    if (!this.frameTimer) this.frameTimer = setTimeout(() => { this.frameTimer = null; if (this.live && !this.frameShown) this.markFrame(); }, FRAME_FALLBACK_MS);
  }

  markFrame(): void {
    clearTimeout(this.frameTimer as ReturnType<typeof setTimeout>);
    this.frameTimer = null;
    this.frameShown = true;
    if (this.p['video-params']) this.showVideo();
    // Le chargeur (fanart du film) attend aussi cette image : refreshUI réévalue la sortie du chargement.
    this.emit('state');
  }

  /** Vrai tant que mpv n'a pas affiché la première image du chargement en cours (coque qui l'annonce seulement). */
  waitingFrame() {
    return this.frameEvents && !this.frameShown;
  }

  /**
   * Première image : la page ne devient transparente qu'une fois mpv prêt à dessiner. Avant, la fenêtre derrière la page
   * (blanche sous WebView2) apparaissait pendant le fondu du chargeur, le temps que mpv affiche sa première image.
   */
  showVideo() {
    if (!this.live || this.transparent) return;
    // Plein écran : la page ne devient transparente qu'une fois le lecteur opaque sur elle (fin du fondu d'ouverture, body.lp-covered),
    // sinon on verrait la fenêtre derrière la page pendant l'animation. En miniature, la page reste là : pas d'attente.
    if (isFull() && !document.body.classList.contains('lp-covered')) {
      if (!this.coverWait) {
        // Réévalué à la fin du fondu, ou si le lecteur passe en miniature entre-temps (lsplayer:state).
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
    const els: HTMLElement[] = [];
    for (let c: HTMLElement | null = this.container; c; c = c.parentElement) els.push(c);
    els.push(document.body, document.documentElement);
    els.forEach((el) => { el.style.background = on ? 'transparent' : ''; });
    this.transparent = on;
    this.hole.keep = els;
    this.syncPage();
  }

  /**
   * Mini-lecteur : l'image mpv est calée dans `rect` (px de la fenêtre) par les marges mpv et la page est percée à cet endroit,
   * au lieu d'être masquée. `null` : retour au plein lecteur (marges à 0, page masquée sous la vidéo comme avant).
   */
  setMini(rect: Rect | null): void {
    this.miniRect = rect ? { ...rect } : null;
    this.syncPage();
  }

  syncPage() {
    const mini = this.transparent && this.miniRect;
    // Le reste de la page (accueil, fiche…) masquerait la vidéo mpv, qui est sous la fenêtre web : body.lp-covered le masque (player.css).
    this.hole.apply(mini ? this.miniRect : null);
    this.sendMargins(mini ? mpvMargins(this.miniRect as Rect, { width: window.innerWidth, height: window.innerHeight }) : { ...ZERO_MARGINS });
  }

  sendMargins(m: MpvMargins): void {
    if (sameMargins(this.margins, m)) return;
    this.margins = m;
    marginProps(m).forEach(([name, value]) => this.ipc.send('mpv-set-prop', [name, value]));
  }

  async load({ url, startAt, backend = 'mpv' }: { url: string; startAt?: number | null; backend?: ShellBackend | string }): Promise<void> {
    this.live = true;
    this.loaded = false;
    // Position et durée du fichier précédent oubliées : jusqu'aux premières mesures du nouveau fichier, elles seraient prises
    // pour les siennes (une watch party y voyait un saut et l'envoyait à tout le salon).
    this.p['time-pos'] = startAt || 0;
    this.p.duration = 0;
    this.p.seeking = false;
    this.p['paused-for-cache'] = false;
    this.p['video-params'] = null;
    // Nouveau fichier (changement de source, épisode suivant) : la page redevient opaque jusqu'à sa première image, sinon le
    // bureau apparaissait derrière la fenêtre le temps que mpv ouvre le fichier.
    this.frameShown = false;
    clearTimeout(this.frameTimer as ReturnType<typeof setTimeout>);
    this.frameTimer = null;
    this.clearCoverWait();
    if (this.transparent) { this.container.classList.remove('is-video'); this.setTransparent(false); }
    this.ipc.send('mpv-command', ['stop']);
    // Pas de transparence ici : elle arrive avec la première image (showVideo).
    // La syntaxe de loadfile dépend de la version de mpv, annoncée juste après l'observation de `mpv-version`.
    if (!this.version) await new Promise((r) => setTimeout(r, 400));
    // Ordre : stop, moteur, puis props de tampon (elles visent le moteur choisi, pas l'ancien), puis loadfile.
    this.setBackend(backend);
    // Mémoire tampon (réglage « Mémoire tampon ») : mpv la lit à l'ouverture du fichier, donc elle part avant le loadfile.
    mpvBufferProps(getBufferLevel()).forEach(([name, value]) => this.ipc.send('mpv-set-prop', [name, value]));
    // Mode nuit (filtre audio choisi par la coque) ; une coque antérieure refuse `af` sans autre effet.
    this.setNight(nightStored());
    this.ipc.send('mpv-command', ['loadfile', ...loadfileArgs(url, startAt || 0, mpvVersionAtLeast(this.version || '0.0', '0.39'))]);
    this.ipc.send('mpv-set-prop', ['sid', 'no']);
    this.ipc.send('mpv-set-prop', ['secondary-sid', 'no']);
    this.ipc.send('mpv-set-prop', ['pause', false]);
    this.ipc.send('mpv-set-prop', ['mute', 'no']);
  }

  /**
   * Moteur de la coque (mpv ou libVLC intégré), envoyé à l'arrêt, avant `loadfile`. Rien tant que la coque n'annonce pas libVLC
   * (ancienne coque inchangée) ; ensuite seulement si on demande libVLC, ou si un moteur a déjà été fixé (retour à mpv).
   */
  setBackend(backend: ShellBackend | string): void {
    if (!shellHasLibvlc()) return;
    if (backend !== 'libvlc' && !this.backendFixed) return;
    this.backendFixed = true;
    this.ipc.send('player-set-backend', { backend });
  }

  destroy() {
    this.live = false;
    this.clearCoverWait();
    clearTimeout(this.frameTimer as ReturnType<typeof setTimeout>);
    this.frameTimer = null;
    this.ipc.send('mpv-command', ['stop']);
    this.container.classList.remove('is-video');
    this.setTransparent(false);
  }

  play() { this.ipc.send('mpv-set-prop', ['pause', false]); }
  pause() { this.ipc.send('mpv-set-prop', ['pause', true]); }
  seek(t: number): void { this.p['time-pos'] = Math.max(0, t); this.ipc.send('mpv-set-prop', ['time-pos', Math.max(0, t)]); }
  // Mise à jour immédiate de l'état : l'icône suit le clic sans attendre (ni dépendre de) l'écho de mpv.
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
  /** Second sous-titre affiché en haut de l'image (propriété `secondary-sid` de mpv, autorisée par la coque). */
  supportsSecondary() { return true; }
  setSecondarySubtitleTrack(id: string | number | null): void { this.ipc.send('mpv-set-prop', ['secondary-sid', id === null ? 'no' : Number(id)]); }
  nativeCues(): Array<{ start: number; end: number; text: string }> { return []; }
  supportsPip() { return true; } // image dans l'image gérée par la coque (fenêtre réduite), voir session.togglePip
  togglePip() { return Promise.resolve(); }
}

/** Délai pendant lequel une commande locale (play/pause) fait foi sur l'état périmé que le natif peut encore renvoyer. */
const NATIVE_INTENT_MS = 2000;
/** Avance maximale de la position interpolée sans évènement du natif (ms). */
const NATIVE_INTERP_MAX_MS = 1000;

/** Lecteur natif Android (libVLC, plugin Capacitor) : l'activité native porte l'image, le son et ses propres contrôles ;
 * ce moteur ne fait que relayer ses évènements (état, pistes, fin, erreur) et ses commandes. */
export class NativeEngine extends Emitter {
  kind: string;
  plugin: LaststreamPlayerPlugin;
  clock: () => number;
  p: NativeState;
  audio: NativeTrack[];
  subs: NativeTrack[];
  loaded: boolean;
  live: boolean;
  closeTimer: ReturnType<typeof setTimeout> | null;
  intent: { paused: boolean; until: number } | null;
  loadId: number;
  night?: boolean;
  /** `clock` : horloge en ms (injectable pour les tests). La position est interpolée entre deux évènements du natif. */
  constructor(plugin: LaststreamPlayerPlugin, clock = () => Date.now()) {
    super();
    this.kind = 'native';
    this.plugin = plugin;
    this.clock = clock;
    this.p = { time: 0, at: clock(), duration: 0, paused: false, buffering: true, rate: 1 };
    this.audio = [];
    this.subs = [];
    this.loaded = false;
    this.live = false;
    this.closeTimer = null;
    /** Commande locale récente { paused, until } : le natif ne la contredit pas avant sa confirmation ou son délai. */
    this.intent = null;
    /** Numéro du chargement en cours, envoyé à `open` et renvoyé par le natif dans les évènements du média. */
    this.loadId = Math.floor(Math.random() * 1e6);
    const listen = plugin as unknown as NativeListen;
    const on = (ev: string, fn: (d: NativeData) => void) => { listen.addListener(ev, (d) => { if (this.live) fn(d || {}); }).catch(() => {}); };
    // Évènements du média : celui d'un chargement précédent (ancienne source ou ancien épisode, encore en lecture le temps que le
    // natif bascule) est écarté. Il passait pour la première mesure du nouveau média, et une watch party y voyait un saut.
    // Un APK ancien n'envoie pas de numéro : tout est accepté, comme avant.
    const media = (ev: string, fn: (d: NativeData) => void) => on(ev, (d) => { if (typeof d.loadId !== 'number' || d.loadId === this.loadId) fn(d); });
    media('state', (d) => { this.setState(d); this.emit('state'); });
    media('progress', (d) => { this.setState(d); this.emit('state'); });
    media('tracks', (d) => { this.audio = d.audio || []; this.subs = d.subs || []; this.emit('tracks'); });
    media('ended', (d) => { this.setState(d); this.emit('ended'); });
    media('error', (d) => this.emit('error', new Error('native:' + (d.code || 'inconnue'))));
    // La fermeture par l'utilisateur est toujours transmise, même si la session prépare déjà une autre source.
    // Activité fermée : la position reçue est la dernière ; elle ne doit plus avancer avec l'horloge.
    listen.addListener('closed', (d) => { this.intent = null; this.setState({ ...d, paused: true }); this.emit('closed', d); }).catch(() => {});
    on('selectSource', (d) => this.emit('selectSource', d));
    on('selectEpisode', (d) => this.emit('selectEpisode', d));
    on('loadSeason', (d) => this.emit('loadSeason', d));
    on('nextEpisode', () => this.emit('next'));
    on('trackChanged', (d) => this.emit('trackChanged', d));
    // Toujours transmis, comme `closed` : perdu pendant une recherche de source (moteur détaché), la page croyait la vignette encore
    // affichée et, à l'épisode suivant, mettait le lecteur plein écran en pause au lieu de le fermer (il cachait la recherche).
    listen.addListener('miniChanged', (d) => this.emit('mini', !!(d && d.mini))).catch(() => {});
    on('openParty', () => this.emit('openParty'));
    on('openFriends', () => this.emit('openFriends'));
    // Couche sociale (LAST-1612) : réaction et réponse posées dans le natif, erreur à afficher.
    on('react', (d) => this.emit('react', d));
    on('reply', (d) => this.emit('reply', d));
    on('replyText', (d) => this.emit('replyText', d));
    on('socialError', (d) => this.emit('socialError', d));
    // Mode nuit basculé dans le panneau natif : le choix est mémorisé côté page (même réglage que les autres lecteurs).
    on('nightMode', (d) => { if (d && typeof d.enabled === 'boolean') { this.night = d.enabled; storeNight(d.enabled); } });
    // « Qui est à l'écran ? » (LAST-1692) : image à analyser, puis filmographie ou casting (lecteur déjà en vignette).
    on('whoFrame', (d) => this.emit('whoFrame', d));
    on('whoPerson', (d) => this.emit('whoPerson', d));
    on('whoCast', () => this.emit('whoCast'));
    // Karaoké (LAST-1729) : mot touché dans le calque natif, ajout au carnet demandé.
    on('karaokeWord', (d) => this.emit('karaokeWord', d));
    on('karaokeAdd', (d) => this.emit('karaokeAdd', d));
  }

  setState(d: NativeData): void {
    const p = this.p;
    // La position interpolée jusqu'ici devient la base, avant que les nouveaux champs ne s'appliquent (pas de saut).
    const now = this.clock();
    this.rebase(now);
    if (typeof d.position === 'number') p.time = d.position;
    if (typeof d.duration === 'number' && d.duration > 0) p.duration = d.duration;
    if (typeof d.paused === 'boolean') this.applyPaused(d.paused, now);
    if (typeof d.buffering === 'boolean') p.buffering = d.buffering;
    if (typeof d.rate === 'number') p.rate = d.rate;
    // Pause posée par le système (activité arrêtée, perte du focus audio) : voir PlayerLike.suspended. Absent d'un APK ancien.
    if (typeof d.suspended === 'boolean') p.suspended = d.suspended;
    if (!this.loaded && p.duration > 0 && p.time > 0) { this.loaded = true; this.emit('ready'); }
  }

  /** État « en pause » rapporté par le natif. Une commande locale récente fait foi : un état qui la contredit est périmé
   * (le natif n'a pas encore pris la commande) et ignoré, jusqu'à sa confirmation ou son délai. */
  applyPaused(paused: boolean, now: number): void {
    const it = this.intent;
    this.intent = null;
    if (it && now < it.until && paused !== it.paused) { this.intent = it; return; }
    this.p.paused = paused;
  }

  /** Position à l'instant `now` : entre deux évènements, la lecture avance au rythme de la vitesse, sans dépasser une seconde
   * après le dernier évènement, et bornée à la durée. */
  positionAt(now: number): number {
    const p = this.p;
    if (p.paused || p.buffering || !this.loaded || !this.live) return p.time;
    const t = Math.max(0, p.time + (Math.min(now - p.at, NATIVE_INTERP_MAX_MS) / 1000) * (p.rate || 1));
    return p.duration > 0 ? Math.min(t, p.duration) : t;
  }

  /** Fait de la position interpolée à `now` la nouvelle base (instant `now`). */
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

  /** Fermeture différée : un `load` immédiat (épisode suivant, autre source) réutilise l'activité sans la fermer. */
  destroy() {
    this.live = false;
    clearTimeout(this.closeTimer as ReturnType<typeof setTimeout>);
    this.closeTimer = setTimeout(() => { this.plugin.close().catch(() => {}); }, 700);
  }

  /** La session prépare une autre source ou un autre épisode : l'activité reste ouverte (en attente), sans évènements. */
  detach() {
    this.live = false;
    clearTimeout(this.closeTimer as ReturnType<typeof setTimeout>);
  }

  closeNow() {
    this.live = false;
    clearTimeout(this.closeTimer as ReturnType<typeof setTimeout>);
    this.plugin.close().catch(() => {});
  }

  /** État réel de la vignette native (vrai : affichée). Faux si le natif ne répond pas. */
  isMini(): Promise<boolean> { return this.plugin.getState().then((st) => !!(st && st.mini), () => false); }

  /** Vignette flottante native : renvoie vrai si elle est affichée. */
  minimize(): Promise<boolean> { return this.plugin.minimize().then((r) => !!(r && r.mini), () => false); }
  expand(): Promise<boolean> { return this.plugin.expand().then((r) => !!(r && r.mini), () => false); }

  // Commandes locales : l'état change tout de suite (sans attendre l'évènement du natif), pour que le contrôleur de watch party
  // ne prenne pas son écho pour une action locale.
  play() { this.command(false); this.plugin.play().catch(() => {}); }
  pause() { this.command(true); this.plugin.pause().catch(() => {}); }
  /** Commande locale optimiste : l'état change tout de suite et fait foi le temps que le natif la confirme. */
  command(paused: boolean): void {
    const now = this.clock();
    this.rebase(now);
    this.p.paused = paused;
    this.intent = { paused, until: now + NATIVE_INTENT_MS };
  }
  seek(t: number): void { this.p.time = Math.max(0, t); this.p.at = this.clock(); this.plugin.seek({ position: Math.max(0, t) }).catch(() => {}); }
  setVolume() { /* volume du système */ }
  setMuted() { /* volume du système */ }
  setRate(r: number): void { this.plugin.setRate({ rate: r }).catch(() => {}); }
  /** Un APK antérieur n'a pas `setNightMode` : le réglage s'appliquera après sa mise à jour. */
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
  /** Couche sociale (LAST-1612) : envois facultatifs, un APK ancien sans ces méthodes ignore l'appel. */
  setSocial(s: unknown): void { this.optional('setSocial', s); }
  /** Réponse de la page à une image `whoFrame` (APK ancien : sans effet). */
  whoResult(r: unknown): void { this.optional('whoResult', r); }
  /** Bouton « Qui est à l'écran ? » du natif, quand le casting arrive après l'ouverture (APK ancien : sans effet). */
  setWho(enabled: boolean): void { this.optional('setWho', { enabled }); }
  setNotes(notes: unknown): void { this.optional('setNotes', { notes }); }
  /** Karaoké (LAST-1729) : répliques calées de la piste externe `url` (APK ancien : sans effet). */
  setKaraoke(o: unknown): void { this.optional('setKaraoke', o); }
  karaokeWordInfo(o: unknown): void { this.optional('karaokeWordInfo', o); }
  /** Décalage des sous-titres de libVLC (synchro automatique), en millisecondes. */
  setSubtitleDelay(ms: number): void { this.optional('setSubtitleDelay', { ms: Math.round(ms) }); }
  pushMessage(m: unknown): void { this.optional('pushMessage', m); }
  optional(name: string, arg: unknown): void {
    try {
      const fn = (this.plugin as unknown as Record<string, unknown>)[name];
      if (typeof fn === 'function') Promise.resolve(fn.call(this.plugin, arg)).catch(() => {});
    } catch (_) { /* méthode absente ou refusée : sans effet */ }
  }
  nativeCues(): Array<{ start: number; end: number; text: string }> { return []; }
  supportsSecondary() { return false; } // un seul sous-titre libVLC à la fois
  supportsPip() { return false; }
  togglePip() { return Promise.resolve(); }
}
