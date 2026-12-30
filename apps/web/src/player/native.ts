import { Capacitor, CapacitorHttp, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { SkipSegment } from './skip';
import { normalizeLang, trackLang, type AudioTrack, type SubtitleTrack } from './tracks';
import { t as tr } from '../i18n';

export type SourceStatus = 'cached' | 'uncached' | 'direct';

export interface NativeOpenOptions {
  url: string;
  title?: string;
  subtitle?: string;
  startPosition?: number;
  loadId?: number;
  preferredAudioLang?: string;
  preferredSubLang?: string;
  subMode?: 'auto' | 'always' | 'off';
  subtitles?: Array<{ url: string; lang: string; label: string }>;
  skipSegments?: Array<{ kind: string; start: number; end: number; inferred?: boolean; confidence?: number }>;
  nextEpisode?: { title: string; still?: string; note?: string } | null;
  headers?: Record<string, string>;
  sources?: NativeSource[];
  episodes?: NativeEpisodes | null;
  durationSec?: number;
  networkCachingMs?: number;
  nightMode?: boolean;
  who?: boolean;
}

export interface NativeSource {
  id: string; label: string; detail: string; current: boolean; group?: string;
  quality?: string; sourceType?: string; codec?: string; audio?: string; hdr?: string[];
  langs?: Array<{ label: string; verified: boolean }>;
  size?: string; bitrate?: string; release?: string; releaseGroup?: string;
  status?: SourceStatus; statusLabel?: string; provider?: string;
  origins?: string[]; copies?: number;
}

interface NativeEpisode {
  season: number; episode: number; title: string; still?: string; durationMin?: number;
  watched: boolean; progress: number; current: boolean; aired: boolean;
}

export interface NativeEpisodes {
  seasons: Array<{ number: number; name: string }>;
  currentSeason: number;
  items: NativeEpisode[];
}

export interface NativeTrack { id: number; label: string; lang: string; selected: boolean; url?: string }

export interface NativeViewer { id: string; name: string; initial?: string; avatarUrl?: string }

export interface NativeNote { id: string; pos: number; kind: 'emoji' | 'text'; body: string; by: NativeViewer; mine: boolean }

type NativeRoomSync = 'synced' | 'catching' | 'waiting';

export interface NativeRoom { members: number; host: boolean; sync: NativeRoomSync }

export interface NativeSocial { enabled: boolean; quick: string[]; more: string[]; viewers: NativeViewer[]; room: NativeRoom | null }

export interface NativeMessage { id: string; from: NativeViewer; body: string }

interface NativeEvents {
  progress: { position: number; duration: number };
  state: { position: number; duration: number; paused: boolean; buffering: boolean; rate: number; ended?: boolean };
  tracks: { audio: NativeTrack[]; subs: NativeTrack[] };
  ended: { position: number; duration: number };
  closed: { position: number; duration: number };
  error: { code: string; position?: number };
  nextEpisode: { position: number; duration: number };
  selectSource: { id: string; position: number };
  selectEpisode: { season: number; episode: number };
  loadSeason: { season: number };
  trackChanged: { kind: 'audio' | 'sub'; id: number; lang: string; label: string };
  miniChanged: { mini: boolean };
  react: { emoji: string; pos: number };
  reply: { messageId: string; emoji: '😂' | '❤️' };
  replyText: { messageId: string; text: string };
  socialError: { message: string };
  nightMode: { enabled: boolean };
  whoFrame: { id: number; width: number; height: number; jpeg: string };
  sensitiveFrame: { jpeg: string };
  whoPerson: { id: string };
  whoCast: Record<string, never>;
  karaokeWord: { cue: number; word: number; position: number };
  karaokeAdd: { cue: number; word: number; position: number };
}

interface NativeWhoResult {
  id: number;
  faces: Array<{ x: number; y: number; w: number; h: number; name: string; role: string; personId: string }>;
  message: string;
}

export interface LaststreamPlayerPlugin {
  open(options: NativeOpenOptions): Promise<void>;
  update(options: { skipSegments?: NativeOpenOptions['skipSegments']; nextEpisode?: NativeOpenOptions['nextEpisode']; title?: string; subtitle?: string; sources?: NativeSource[]; episodes?: NativeEpisodes | null }): Promise<void>;
  addSubtitles(options: { subtitles: NonNullable<NativeOpenOptions['subtitles']> }): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  seek(options: { position: number }): Promise<void>;
  setRate(options: { rate: number }): Promise<void>;
  setAudioTrack(options: { id: number }): Promise<void>;
  setSubtitleTrack(options: { id: number }): Promise<void>;
  setSubtitleDelay(options: { ms: number }): Promise<void>;
  getState(): Promise<{ open: boolean; mini?: boolean } & Partial<NativeEvents['state']>>;
  close(): Promise<void>;
  minimize(): Promise<{ mini: boolean }>;
  expand(): Promise<{ mini: boolean }>;
  setSocial?(options: NativeSocial): Promise<void>;
  setNotes?(options: { notes: NativeNote[] }): Promise<void>;
  pushMessage?(options: NativeMessage): Promise<void>;
  setNightMode?(options: { enabled: boolean }): Promise<void>;
  setWho?(options: { enabled: boolean }): Promise<void>;
  whoResult?(options: NativeWhoResult): Promise<void>;
  setSensitive?(options: { enabled: boolean; mode?: 'blur' | 'hide'; fps?: number; reveal?: boolean }): Promise<void>;
  sensitiveResult?(options: { hidden: boolean; label: string }): Promise<void>;
  setKaraoke?(options: { url: string; from?: number; cues?: Array<{ s: number; e: number; w: string[]; t: number[]; p: boolean; k?: number[] }>; style?: string }): Promise<void>;
  karaokeWordInfo?(options: { cue: number; word: number; title: string; lang: string; senses: string[]; note: string; added: boolean; busy: boolean }): Promise<void>;
  addListener<E extends keyof NativeEvents>(event: E, fn: (data: NativeEvents[E]) => void): Promise<PluginListenerHandle>;
}

export const NativePlayer = registerPlugin<LaststreamPlayerPlugin>('LaststreamPlayer');

export function isNativePlayer(): boolean {
  try {
    return Capacitor.isNativePlatform() && (Capacitor.isPluginAvailable('LaststreamMpv') || Capacitor.isPluginAvailable('LaststreamPlayer'));
  } catch {
    return false;
  }
}

export function toNativeSegments(list: readonly SkipSegment[]): NonNullable<NativeOpenOptions['skipSegments']> {
  return list.filter((s) => s.kind === 'credits' || s.kind === 'postcredits' || typeof s.confidence !== 'number' || s.confidence >= 0.5).map((s) => ({ kind: s.kind, start: s.start, end: s.end, ...(s.inferred ? { inferred: true } : {}), ...(typeof s.confidence === 'number' ? { confidence: s.confidence } : {}) }));
}

export function toNativeSubtitles(list: readonly SubtitleTrack[], preferredLang: string): Array<{ url: string; lang: string; label: string }> {
  const pref = normalizeLang(preferredLang);
  const keep = (lang: string, max: number) => list.filter((t) => t.url && t.lang === lang).slice(0, max);
  const picked = [...keep(pref, 4), ...(pref !== 'en' ? keep('en', 2) : [])];
  return picked.map((t) => ({ url: t.url as string, lang: t.lang, label: t.label }));
}

export function nativeAudioTracks(list: readonly NativeTrack[]): AudioTrack[] {
  return list.map((t) => ({ id: String(t.id), title: t.label, lang: trackLang(t.lang, t.label), codec: '', channels: 0, selected: t.selected, label: t.label }));
}

export function nativeSubtitleTracks(list: readonly NativeTrack[]): SubtitleTrack[] {
  return list.map((t): SubtitleTrack => ({
    id: String(t.id), title: t.label, lang: trackLang(t.lang, t.label), codec: '', forced: /forc/i.test(t.label), origin: 'embedded', renderable: true, engineId: t.id, selected: t.selected, label: t.label,
  }));
}

export async function nativeFetch(url: string, init: RequestInit = {}, timeoutMs = 8000): Promise<Response> {
  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((v, k) => { headers[k] = v; });
  let data: unknown;
  if (typeof init.body === 'string') {
    try { data = JSON.parse(init.body); } catch { data = init.body; }
  }
  const r = await CapacitorHttp.request({ url, method: (init.method ?? 'GET').toUpperCase(), headers, data, connectTimeout: timeoutMs, readTimeout: timeoutMs, responseType: 'text' });
  const text = typeof r.data === 'string' ? r.data : JSON.stringify(r.data ?? null);
  return new Response(text, { status: r.status, headers: { 'content-type': 'application/json' } });
}

const GROUP_LABEL: Record<string, string> = { '2160p': '4K', '1440p': '2K', '1080p': '1080p', '720p': '720p', SD: 'SD', other: tr('Autres') };

interface SourceLike {
  index: number; group: string; playable?: boolean; sizeLabel?: string; bitrateLabel?: string;
  quality?: string; sourceType?: string; codec?: string; audio?: string; hdr?: string[];
  langs?: Array<{ label: string; verified: boolean }>;
  filename?: string; releaseGroup?: string; status?: SourceStatus; statusLabel?: string; provider?: string;
  origins?: Array<{ name: string }>; copies?: number;
}

export function toNativeSources<V extends SourceLike>(views: readonly V[], currentIndex: number | null, line: (v: V) => string, origins: (v: V) => string): NativeSource[] {
  return views.filter((v) => v.playable !== false).map((v) => {
    const langs = (v.langs ?? []).map((l) => ({ label: l.label, verified: !!l.verified }));
    const names = (v.origins ?? []).map((o) => o.name);
    return {
      id: String(v.index),
      label: line(v),
      detail: [v.sizeLabel, v.bitrateLabel, origins(v)].filter(Boolean).join(' · '),
      current: v.index === currentIndex,
      group: GROUP_LABEL[v.group] ?? tr('Autres'),
      quality: v.quality || undefined,
      sourceType: v.sourceType || undefined,
      codec: v.codec || undefined,
      audio: v.audio || undefined,
      hdr: v.hdr?.length ? v.hdr : undefined,
      langs: langs.length ? langs : undefined,
      size: v.sizeLabel || undefined,
      bitrate: v.bitrateLabel || undefined,
      release: v.filename || undefined,
      releaseGroup: v.releaseGroup || undefined,
      status: v.status || undefined,
      statusLabel: v.statusLabel || undefined,
      provider: v.provider || undefined,
      origins: names.length ? names : undefined,
      copies: (v.copies ?? 0) > 1 ? v.copies : undefined,
    };
  });
}

interface EpisodeLike { episode: number; name?: string; runtime?: number | null; still?: string; aired?: boolean; playable?: boolean }

export function toNativeEpisodes(
  seasons: ReadonlyArray<{ season: number; count: number }>,
  loaded: ReadonlyMap<number, readonly EpisodeLike[]>,
  cur: { season: number | null | undefined; episode: number | null | undefined },
  state: (season: number, episode: number) => { watched: boolean; progress: number },
): NativeEpisodes | null {
  if (!seasons.length && !loaded.size) return null;
  const items: NativeEpisode[] = [];
  loaded.forEach((list, season) => {
    list.forEach((e) => {
      const st = state(season, e.episode);
      items.push({
        season, episode: e.episode, title: e.name || '', still: e.still || undefined, durationMin: e.runtime || 0,
        watched: st.watched, progress: st.progress, current: season === cur.season && e.episode === cur.episode, aired: (e.playable ?? e.aired) !== false,
      });
    });
  });
  return {
    seasons: seasons.map((s) => ({ number: s.season, name: tr('Saison {season}', { season: s.season }) })),
    currentSeason: cur.season ?? seasons[0]?.season ?? 1,
    items,
  };
}
