import type { DecodeCap } from '../../relay/protocol';
import { chooseCompatibleSource, fileCodecsOf, type ChoiceResult, type FileCodecs, type SourceLike } from '../../party/compat';
import type { MediaCaps } from '../server';
import { t } from '../../i18n';
import { httpFetch } from '../../data/network';

export type AudioPlan =
  | { mode: 'none' | 'native' | 'app' }
  | { mode: 'unsupported'; codec: string; note: string }
  | { mode: 'cors'; note: string }
  | { mode: 'stalled'; note: string };

export const NOTE_CORS = t('Son non disponible dans le navigateur pour cette source');
export const NOTE_STALLED = t('Son indisponible : la source met trop de temps à répondre');
export const NOTE_DTS = t('Son DTS non pris en charge par le navigateur');
export const DOLBY_HINT = t('Pour le son Dolby, ouvre Laststream dans Microsoft Edge ou dans l’app Windows/Android');

const LABEL: Record<string, string> = { dts: 'DTS', truehd: 'TrueHD', ac3: 'AC-3', eac3: 'E-AC-3', aac: 'AAC', opus: 'Opus', flac: 'FLAC', mp3: 'MP3', vorbis: t('Vorbis') };
const label = (codec: string): string => LABEL[codec] ?? codec.toUpperCase();

function unsupportedNote(codec: string): string {
  return codec === 'dts' ? NOTE_DTS : t('Son {codec} non pris en charge par le navigateur', { codec: label(codec) });
}

const NO_DECODER = new Set(['dts', 'truehd']);
export const isAc3Family = (codec: string): boolean => codec === 'ac3' || codec === 'eac3';

export interface AudioPlanInput {
  web: boolean;
  hls: boolean;
  url: string | null;
  codec: string | null;
  container: string;
  caps: Pick<MediaCaps, 'audioCodecs' | 'dolbyNative'>;
  appCanDecode: boolean;
  range: 'ok' | 'denied' | 'norange' | 'error';
  nativeSilent?: boolean;
}

export function browserPlaysAudio(codec: string, container: string, caps: Pick<MediaCaps, 'audioCodecs' | 'dolbyNative'>): boolean {
  if (!caps.audioCodecs.includes(codec)) return false;
  if (isAc3Family(codec) && /matroska|webm/i.test(container) && !caps.dolbyNative) return false;
  return true;
}

export function chooseAudioPlan(i: AudioPlanInput): AudioPlan {
  if (!i.web || i.hls || !i.url || !/^https?:\/\//i.test(i.url) || !i.codec) return { mode: 'none' };
  if (!i.nativeSilent && browserPlaysAudio(i.codec, i.container, i.caps)) return { mode: 'native' };
  if (NO_DECODER.has(i.codec)) return { mode: 'unsupported', codec: i.codec, note: unsupportedNote(i.codec) };
  if (i.range !== 'ok') return { mode: 'cors', note: NOTE_CORS };
  if (!i.appCanDecode) return { mode: 'unsupported', codec: i.codec, note: unsupportedNote(i.codec) };
  return { mode: 'app' };
}

export function chooseAudioPlanBlind(nameCodec: string | null): AudioPlan {
  if (nameCodec && NO_DECODER.has(nameCodec)) return { mode: 'unsupported', codec: nameCodec, note: unsupportedNote(nameCodec) };
  return { mode: 'cors', note: NOTE_CORS };
}

export function nativeAudioSilent(decodedBytes: number | undefined, playedSeconds: number, minSeconds = 2.5): boolean {
  return decodedBytes === 0 && playedSeconds >= minSeconds;
}

export type RangeProbe = 'ok' | 'denied' | 'norange' | 'error';

export async function probeRange(url: string, fetchImpl: typeof fetch = httpFetch, timeoutMs = 8000, signal?: AbortSignal): Promise<RangeProbe> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const onAbort = (): void => ctl.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetchImpl(url, { method: 'GET', headers: { Range: 'bytes=0-0' }, signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
    void res.body?.cancel().catch(() => undefined);
    if (res.status === 206) return 'ok';
    if (res.status === 200) return 'norange';
    return 'error';
  } catch {
    return ctl.signal.aborted ? 'error' : 'denied';
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export function readableCaps(caps: Pick<MediaCaps, 'videoCodecs' | 'audioCodecs'>): DecodeCap[] {
  const out: DecodeCap[] = [];
  const v = (names: string[], cap: DecodeCap): void => { if (names.some((n) => caps.videoCodecs.includes(n))) out.push(cap); };
  v(['h264'], 'h264');
  v(['hevc', 'h265'], 'hevc');
  v(['av1'], 'av1');
  v(['vp9'], 'vp9');
  const a = (name: string, cap: DecodeCap): void => { if (caps.audioCodecs.includes(name)) out.push(cap); };
  a('aac', 'aac');
  a('opus', 'opus');
  a('flac', 'flac');
  return out;
}

export interface AlternativeOptions<V extends SourceLike = SourceLike> {
  probe?: ((view: V, signal: AbortSignal) => Promise<FileCodecs | null>) | null;
  probeLimit?: number;
  timeoutMs?: number;
}

export async function pickReadableAlternative<V extends SourceLike>(
  views: readonly V[], currentIndex: number | null, caps: Pick<MediaCaps, 'videoCodecs' | 'audioCodecs'>, opts: AlternativeOptions<V> = {},
): Promise<ChoiceResult<V> | null> {
  const readable = readableCaps(caps);
  if (!readable.some((c) => c === 'aac' || c === 'opus' || c === 'flac')) return null;
  const guests = [{ id: 'web', caps: readable }];
  const probe = opts.probe ?? (async () => null);
  const pool = views.filter((v) => {
    const a = fileCodecsOf(v).audio;
    return a === null ? !!opts.probe : (readable as readonly string[]).includes(a);
  });
  const res = await chooseCompatibleSource(pool, guests, currentIndex, probe, { probeLimit: opts.probe ? opts.probeLimit : 0, timeoutMs: opts.timeoutMs });
  if (!res) return null;
  const audio = (res.codecs ?? fileCodecsOf(res.view)).audio;
  return audio && (readable as readonly string[]).includes(audio) ? res : null;
}
