/* Clip à partager (LAST-1725) : fabrique la vidéo (MP4) ou le GIF d'un passage, sur l'appareil. Module chargé à la demande
 * (mediabunny + gifenc ne pèsent rien au démarrage). Les octets sont lus par plages chez la source de la lecture (ByteSource,
 * comme les miniatures), décodés et réencodés par WebCodecs ; les sous-titres sont dessinés sur chaque image. */

import {
  ALL_FORMATS, BufferTarget, CanvasSink, Conversion, CustomSource, Input, Mp4OutputFormat, Output, Quality,
  getFirstEncodableAudioCodec, getFirstEncodableVideoCodec,
  type InputAudioTrack, type InputVideoTrack, type VideoSample,
} from 'mediabunny';
import { ByteSource, type FetchRange } from '../thumbs/bytes';
import { GIF_HEIGHT, VIDEO_HEIGHT, gifTimes, outputSize, pickAudioIndex, wrapLines, type ClipFormat, type Range } from './plan';

export interface ClipJob {
  fetchRange: FetchRange;
  range: Range;
  format: ClipFormat;
  /** Texte du sous-titre à l'instant `t` (secondes du titre), null sans sous-titre. */
  subtitleAt?: (t: number) => string | null;
  /** Langue audio écoutée (deux lettres) : la piste gardée dans la vidéo. */
  audioLang?: string;
  signal: AbortSignal;
  onProgress?: (fraction: number) => void;
  /** Décodeur AC-3 / E-AC-3 (wasm), chargé seulement si la piste choisie en a besoin. */
  loadAc3?: () => Promise<void>;
}

export interface ClipResult {
  blob: Blob;
  width: number;
  height: number;
  /** Vidéo sans le son : format audio que l'appareil ne sait pas décoder. */
  muted: boolean;
}

/** Débits visés : environ 5 Mo pour 15 s en 720p, sous les limites d'envoi des messageries. */
const VIDEO_BITRATE = 2_500_000;
const AUDIO_BITRATE = 128_000;

const fail = (code: string, cause?: unknown): Error => new Error('clip_' + code, cause === undefined ? undefined : { cause });

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function makeCanvas(width: number, height: number): { canvas: HTMLCanvasElement | OffscreenCanvas; ctx: Ctx } {
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
  const ctx = canvas.getContext('2d', { willReadFrequently: false }) as Ctx | null;
  if (!ctx) throw fail('failed');
  return { canvas, ctx };
}

/** Sous-titre en bas de l'image, blanc cerné de noir (lisible sur toute image, comme à la télé), et la signature discrète. */
function drawOverlay(ctx: Ctx, width: number, height: number, text: string | null): void {
  const fs = Math.max(13, Math.round(height * 0.058));
  if (text) {
    ctx.font = `600 ${fs}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const lines = wrapLines(text, width * 0.9, (s) => ctx.measureText(s).width);
    const lh = Math.round(fs * 1.22);
    let y = height - Math.round(height * 0.065) - (lines.length - 1) * lh;
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(2, fs * 0.2);
    ctx.strokeStyle = 'rgba(0,0,0,0.92)';
    ctx.fillStyle = '#fff';
    for (const line of lines) {
      ctx.strokeText(line, width / 2, y);
      ctx.fillText(line, width / 2, y);
      y += lh;
    }
  }
  const ws = Math.max(9, Math.round(height * 0.032));
  ctx.font = `700 ${ws}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.lineWidth = Math.max(1.5, ws * 0.18);
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  const m = Math.round(height * 0.035);
  ctx.strokeText('laststream', width - m, m);
  ctx.fillText('laststream', width - m, m);
}

async function openInput(fetchRange: FetchRange, signal: AbortSignal): Promise<Input> {
  const source = new ByteSource(fetchRange);
  await source.open(signal);
  const size = source.size;
  if (size === null) throw fail('source_unreadable');
  return new Input({
    source: new CustomSource({
      getSize: () => size,
      read: async (start, end) => {
        signal.throwIfAborted();
        return source.read(start, end - start, signal);
      },
      prefetchProfile: 'network',
    }),
    formats: ALL_FORMATS,
  });
}

async function videoTrackOf(input: Input): Promise<InputVideoTrack> {
  let track: InputVideoTrack | null;
  try { track = await input.getPrimaryVideoTrack(); } catch (err) { throw err instanceof Error && err.message.startsWith('clip_') ? err : fail('source_unreadable', err); }
  if (!track) throw fail('source_unreadable');
  if (!(await track.canDecode())) throw fail('codec');
  return track;
}

const isAc3 = (t: InputAudioTrack) => t.codec === 'ac3' || t.codec === 'eac3';

/** Fabrique le clip. Lève Error('clip_<code>') (voir clipErrorCode) ; l'annulation passe par `signal`. */
export async function makeClip(job: ClipJob): Promise<ClipResult> {
  if (typeof VideoDecoder === 'undefined' || typeof VideoEncoder === 'undefined') throw fail('no_webcodecs');
  const input = await openInput(job.fetchRange, job.signal);
  try {
    const track = await videoTrackOf(input);
    return job.format === 'gif' ? await makeGif(job, track) : await makeMp4(job, input, track);
  } finally {
    input.dispose();
  }
}

async function makeMp4(job: ClipJob, input: Input, vtrack: InputVideoTrack): Promise<ClipResult> {
  const { width, height } = outputSize(vtrack.displayWidth, vtrack.displayHeight, VIDEO_HEIGHT);
  const vCodec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'av1'], { width, height });
  if (!vCodec) throw fail('no_webcodecs');
  const audios = await input.getAudioTracks();
  const chosen = audios.length ? audios[pickAudioIndex(audios.map((a) => a.languageCode), job.audioLang)] : null;
  let audioOk = !!chosen;
  if (chosen && isAc3(chosen) && job.loadAc3) {
    try { await job.loadAc3(); } catch { audioOk = false; }
  }
  if (chosen && audioOk) audioOk = await chosen.canDecode().catch(() => false);
  const aCodec = audioOk ? await getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 2, sampleRate: 48000 }) : null;

  const { canvas, ctx } = makeCanvas(width, height);
  const start = job.range.start;
  const process = (sample: VideoSample) => {
    // Les instants de `process` partent de 0 (début du clip) : on retrouve l'instant du titre pour le sous-titre.
    sample.draw(ctx, 0, 0, width, height);
    drawOverlay(ctx, width, height, job.subtitleAt ? job.subtitleAt(start + sample.timestamp) : null);
    return canvas;
  };
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const conversion = await Conversion.init({
    input, output,
    trim: { start: job.range.start, end: job.range.end },
    video: (t) => (t === vtrack
      ? { width, height, fit: 'contain', codec: vCodec, quality: new Quality({ bitrate: VIDEO_BITRATE }), forceTranscode: true, process, processedWidth: width, processedHeight: height }
      : { discard: true }),
    audio: (t) => (aCodec && t === chosen ? { codec: aCodec, numberOfChannels: 2, sampleRate: 48000, quality: new Quality({ bitrate: AUDIO_BITRATE }) } : { discard: true }),
    showWarnings: false,
  });
  if (!conversion.isValid || conversion.utilizedTracks.every((t) => t.type !== 'video')) throw fail('codec');
  const muted = !conversion.utilizedTracks.some((t) => t.type === 'audio');
  conversion.onProgress = (p) => job.onProgress?.(Math.min(1, Math.max(0, p)));
  const onAbort = () => { void conversion.cancel(); };
  job.signal.addEventListener('abort', onAbort, { once: true });
  try {
    await conversion.execute();
  } finally {
    job.signal.removeEventListener('abort', onAbort);
  }
  job.signal.throwIfAborted();
  const buf = (output.target as BufferTarget).buffer;
  if (!buf) throw fail('failed');
  return { blob: new Blob([buf], { type: 'video/mp4' }), width, height, muted };
}

/** Laisse respirer l'interface entre deux images (quantification du GIF sur le fil principal). */
const breathe = () => new Promise<void>((r) => setTimeout(r, 0));

async function makeGif(job: ClipJob, vtrack: InputVideoTrack): Promise<ClipResult> {
  const { width, height } = outputSize(vtrack.displayWidth, vtrack.displayHeight, GIF_HEIGHT);
  const { GIFEncoder, quantize, applyPalette } = await import('gifenc');
  const sink = new CanvasSink(vtrack, { width, height, fit: 'contain', poolSize: 2 });
  const times = gifTimes(job.range);
  const delay = Math.round(1000 / (times.length / Math.max(0.1, job.range.end - job.range.start)));
  const { ctx } = makeCanvas(width, height);
  const gif = GIFEncoder();
  let i = 0;
  for await (const frame of sink.canvasesAtTimestamps(times)) {
    job.signal.throwIfAborted();
    if (frame) ctx.drawImage(frame.canvas, 0, 0, width, height);
    drawOverlay(ctx, width, height, job.subtitleAt ? job.subtitleAt(times[i]) : null);
    const data = ctx.getImageData(0, 0, width, height).data;
    const palette = quantize(data, 256, { format: 'rgb565' });
    gif.writeFrame(applyPalette(data, palette, 'rgb565'), width, height, { palette, delay });
    i += 1;
    job.onProgress?.(i / times.length);
    await breathe();
  }
  if (!i) throw fail('source_unreadable');
  gif.finish();
  return { blob: new Blob([gif.bytes()], { type: 'image/gif' }), width, height, muted: true };
}
