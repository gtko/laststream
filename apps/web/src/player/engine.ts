import type { DesktopEngine } from '../data/prefs';
import type { MediaCaps, Probe } from './server';
import type { ShellBackend } from './shell';
import { trackLang } from './tracks';
import { t } from '../i18n';

type EngineKind = 'mpv' | 'native' | 'direct' | 'hls' | 'av';

export interface EngineChoice {
  engine: EngineKind;
  viaServer: boolean;
  label: string;
  reason: string;
  unsupported?: string;
  backend?: ShellBackend;
  host?: 'android';
}

export interface EngineInput {
  shell: boolean;
  native?: boolean;
  serverUp: boolean;
  probe: Probe | null;
  caps: MediaCaps;
  notWebReady: boolean;
  name: string;
  forceTranscoding?: boolean;
  preferredLang?: string;
  audioTracksSupported?: boolean;
  local?: { name: string; container?: string };
  desktopEngine?: DesktopEngine;
  libvlcAvailable?: boolean;
  androidMpv?: boolean;
  av?: boolean;
  forceAv?: boolean;
}

const AV_LABEL = (): string => t('AVPlayer (décodage dans le navigateur)');

export interface PlayOptions {
  preferredLang?: string;
  audioTracksSupported?: boolean;
}

const ALIASES: Record<string, string[]> = { h264: ['h264', 'avc'], h265: ['h265', 'hevc'], hevc: ['hevc', 'h265'], eac3: ['eac3', 'ec3'], av1: ['av1'] };
const inList = (list: readonly string[], codec: string | undefined): boolean => {
  const c = (codec ?? '').toLowerCase();
  return (ALIASES[c] ?? [c]).some((a) => list.includes(a));
};

export function canPlayProbe(probe: Probe, caps: MediaCaps, opts: PlayOptions = {}): boolean {
  const format = probe.format?.name ?? '';
  const formatOk = caps.formats.some((f) => format.includes(f));
  const audioOk = (s: { channels?: number; codec?: string }): boolean => (s.channels ?? 2) <= caps.maxAudioChannels && inList(caps.audioCodecs, s.codec);
  const streamsOk = probe.streams.every((s) => {
    if (s.track === 'audio') return audioOk(s);
    if (s.track === 'video') return inList(caps.videoCodecs, s.codec);
    return true;
  });
  const hasSubs = probe.streams.some((s) => s.track === 'subtitle');
  const audios = probe.streams.filter((s) => s.track === 'audio');
  const playableAudio = audios.filter((s) => inList(caps.audioCodecs, s.codec));
  if (!opts.audioTracksSupported && playableAudio.length >= 2) return false;
  if (audios.length >= 2 && opts.preferredLang) {
    const want = audios.findIndex((s) => trackLang(s.language ?? s.lang, s.title) === opts.preferredLang);
    const wanted = audios[want];
    if (want > 0 && wanted && !(opts.audioTracksSupported && audioOk(wanted))) return false;
  }
  return formatOk && streamsOk && !hasSubs;
}

export function guessWebPlayable(name: string, notWebReady: boolean): boolean {
  if (notWebReady) return false;
  const [clean = ''] = name.split(/[?#]/);
  return /\.(mp4|m4v|webm)$/i.test(clean);
}

const WEB_LOCAL_CONTAINERS = ['mp4', 'm4v', 'mov', 'webm'];

export function localWebVerdict(container: string, caps: MediaCaps): { ok: true } | { ok: false; reason: string } {
  const c = container.toLowerCase();
  if (!c || WEB_LOCAL_CONTAINERS.includes(c)) return { ok: true };
  if (c === 'mkv' && caps.formats.includes('matroska,webm')) return { ok: true };
  return { ok: false, reason: t('Ce navigateur ne lit pas les fichiers {c}.', { c: c.toUpperCase() }) };
}

export function pickShellBackend(pref: DesktopEngine, libvlcAvailable: boolean): ShellBackend {
  return pref === 'libvlc' && libvlcAvailable ? 'libvlc' : 'mpv';
}

export function shouldRetryOnAv(i: { engine?: string; error: string; av: boolean; alreadyRetried: boolean }): boolean {
  return i.engine === 'direct' && i.av && !i.alreadyRetried && /media-error:[34]\b/.test(i.error);
}

interface LibvlcRetryInput {
  mode: DesktopEngine;
  backend?: ShellBackend;
  videoReady: boolean;
  libvlcAvailable: boolean;
  alreadyRetried: boolean;
}

export function shouldRetryOnLibvlc(i: LibvlcRetryInput): boolean {
  return i.mode === 'auto' && i.backend === 'mpv' && !i.videoReady && i.libvlcAvailable && !i.alreadyRetried;
}

export function chooseEngine(i: EngineInput): EngineChoice {
  if (i.native && i.androidMpv) {
    return { engine: 'mpv', backend: 'mpv', host: 'android', viaServer: false, label: t('mpv (application Android)'), reason: t('Application Android : mpv lit tous les formats, avec le même lecteur que sur le web et Windows.') };
  }
  if (i.native) {
    return { engine: 'native', viaServer: false, label: t('libVLC (lecteur natif Android)'), reason: t('Application Android : le lecteur natif lit tous les formats (HEVC, AV1, DTS, TrueHD, AC3, EAC3).') };
  }
  if (i.shell) {
    const backend = pickShellBackend(i.desktopEngine ?? 'auto', !!i.libvlcAvailable);
    return backend === 'libvlc'
      ? { engine: 'mpv', backend, viaServer: false, label: t('libVLC (application Windows)'), reason: t('Coque Windows : moteur libVLC choisi dans les réglages.') }
      : { engine: 'mpv', backend, viaServer: false, label: t('mpv (application Windows)'), reason: t('Coque Windows détectée : mpv lit tous les formats.') };
  }
  if (i.forceAv && i.av) {
    return { engine: 'av', viaServer: false, label: AV_LABEL(), reason: t('Le navigateur refuse ce format : décodage par l’app (FFmpeg en WebAssembly).') };
  }
  if (i.local) {
    const v = localWebVerdict(i.local.container || (/\.([a-z0-9]{2,5})$/i.exec(i.local.name)?.[1] ?? ''), i.caps);
    const label = t('lecture hors ligne');
    if (!v.ok && i.av) return { engine: 'av', viaServer: false, label: AV_LABEL(), reason: v.reason + ' ' + t('Décodage par l’app (FFmpeg en WebAssembly).') };
    return v.ok
      ? { engine: 'direct', viaServer: false, label, reason: t('Fichier téléchargé, lu depuis cet appareil.') }
      : { engine: 'direct', viaServer: false, label, reason: v.reason, unsupported: v.reason };
  }
  const playable = i.forceTranscoding ? false : i.probe ? canPlayProbe(i.probe, i.caps, { preferredLang: i.preferredLang, audioTracksSupported: i.audioTracksSupported }) : guessWebPlayable(i.name, i.notWebReady);
  if (!playable && !i.serverUp && i.av) {
    return { engine: 'av', viaServer: false, label: AV_LABEL(), reason: t('Le navigateur ne lit pas ce format : décodage par l’app (FFmpeg en WebAssembly).') };
  }
  if (playable || !i.serverUp) {
    return {
      engine: 'direct', viaServer: false, label: t('lecture directe'),
      reason: playable ? t('Fichier lisible par le navigateur.') : t('Serveur de streaming absent : lecture directe tentée.'),
    };
  }
  return {
    engine: 'hls', viaServer: true, label: t('transcodage HLS'),
    reason: i.probe ? t('Codecs, pistes audio ou sous-titres non gérés par le navigateur.') : t('Format incertain : transcodage par le serveur.'),
  };
}

export function detectCaps(canPlayType: (mime: string) => string, opts: { chromium: boolean; maxChannels: number }): MediaCaps {
  const ok = (mime: string): boolean => !!canPlayType(mime);
  const videoCodecs: string[] = [];
  if (opts.chromium || ok('video/mp4; codecs="avc1.42E01E"')) videoCodecs.push('h264');
  if (['hvc1.1.6.L93.B0', 'hev1.1.6.L93.B0', 'hvc1.1.6.L120.B0', 'hev1.1.6.L150.B0'].some((c) => ok('video/mp4; codecs="' + c + '"'))) videoCodecs.push('h265', 'hevc');
  if (ok('video/mp4; codecs="vp9"') || ok('video/webm; codecs="vp9"')) videoCodecs.push('vp9');
  if (ok('video/mp4; codecs="vp8"') || ok('video/webm; codecs="vp8"')) videoCodecs.push('vp8');
  if (ok('video/mp4; codecs="av01.0.05M.08"')) videoCodecs.push('av1');
  const audioCodecs: string[] = [];
  const a = (codec: string, mime: string): void => { if (ok(mime)) audioCodecs.push(codec); };
  a('aac', 'audio/mp4; codecs="mp4a.40.2"');
  a('mp3', 'audio/mp4; codecs="mp3"');
  a('ac3', 'audio/mp4; codecs="ac-3"');
  a('eac3', 'audio/mp4; codecs="ec-3"');
  a('vorbis', 'audio/mp4; codecs="vorbis"');
  a('opus', 'audio/mp4; codecs="opus"');
  a('flac', 'audio/mp4; codecs="flac"');
  const formats = ['mp4'];
  if (opts.chromium) formats.push('matroska,webm', 'webm');
  const dolbyNative = ok('audio/mp4; codecs="ac-3"') || ok('audio/mp4; codecs="ec-3"');
  return { formats, videoCodecs: [...new Set(videoCodecs)], audioCodecs: [...new Set(audioCodecs)], maxAudioChannels: opts.maxChannels, dolbyNative };
}

export type ConversionKind = 'none' | 'audio' | 'video' | 'unknown';

export function probeConversion(probe: Probe | null, caps: MediaCaps, forced = false): ConversionKind {
  if (forced) return 'video';
  if (!probe) return 'unknown';
  const videoBad = probe.streams.some((s) => s.track === 'video' && !inList(caps.videoCodecs, s.codec));
  if (videoBad) return 'video';
  const audioBad = probe.streams.some((s) => s.track === 'audio' && !((s.channels ?? 2) <= caps.maxAudioChannels && inList(caps.audioCodecs, s.codec)));
  return audioBad ? 'audio' : 'none';
}

export const CONVERSION_LABEL: Record<ConversionKind, string> = {
  none: t('Remux seul (aucune conversion)'), audio: t('Conversion audio seulement'), video: t('Conversion vidéo (réencodage)'), unknown: t('Inconnue'),
};

export function directVideoOk(probe: Probe | null, caps: MediaCaps): boolean {
  if (!probe) return false;
  const formatOk = caps.formats.some((f) => (probe.format?.name ?? '').includes(f));
  const videos = probe.streams.filter((s) => s.track === 'video');
  const audios = probe.streams.filter((s) => s.track === 'audio');
  const audioOk = audios.length === 0 || audios.some((s) => (s.channels ?? 2) <= caps.maxAudioChannels && inList(caps.audioCodecs, s.codec));
  return formatOk && videos.length > 0 && videos.every((s) => inList(caps.videoCodecs, s.codec)) && audioOk;
}
