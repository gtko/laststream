import { t as tr } from '../i18n';
import { attachMediaGraph, mediaGraphOf } from './nightPref';
const SAMPLE_MS = 100;

interface LevelSample { t: number; v: number }
interface LevelGraph { ctx: AudioContext; an: AnalyserNode; buf: Float32Array<ArrayBuffer> }
type ProbeVideo = HTMLVideoElement & { _lsLevelGraph?: LevelGraph };
export type ProbeSupport = { ok: boolean; reason: string };
export interface LevelProbe { ok: true; samples: LevelSample[]; start(): void; stop(): void; seconds(): number }
const AudioCtx = (): typeof AudioContext | undefined =>
  window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
const MAX_SAMPLES = 24000;

function sameOriginOrBlob(src: string): boolean {
  if (!src) return false;
  if (src.startsWith('blob:')) return true;
  try { return new URL(src, location.href).origin === location.origin; } catch (_) { return false; }
}

export function levelProbeSupported(video: HTMLVideoElement): ProbeSupport {
  if (!AudioCtx()) return { ok: false, reason: tr('Ce navigateur n’a pas WebAudio.') };
  if (!sameOriginOrBlob(video.currentSrc || video.src)) return { ok: false, reason: tr('Disponible en lecture convertie (HLS) ; ce flux direct vient d’une autre origine.') };
  return { ok: true, reason: '' };
}

export function createLevelProbe(video: ProbeVideo): LevelProbe | { ok: false; reason: string } {
  const Ctx = AudioCtx();
  if (!Ctx) return { ok: false, reason: tr('Ce navigateur n’a pas WebAudio.') };
  if (!sameOriginOrBlob(video.currentSrc || video.src)) return { ok: false, reason: tr('Disponible en lecture convertie (HLS) ; ce flux direct vient d’une autre origine.') };
  let graph: LevelGraph | undefined = video._lsLevelGraph;
  try {
    if (!graph) {
      const media = mediaGraphOf(video) || attachMediaGraph(video, new Ctx());
      const ctx = media.ctx;
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 1200;
      band.Q.value = 0.45;
      const an = ctx.createAnalyser();
      an.fftSize = 1024;
      media.src.connect(band);
      band.connect(an);
      graph = { ctx, an, buf: new Float32Array(an.fftSize) };
      video._lsLevelGraph = graph;
    }
  } catch (_) {
    return { ok: false, reason: tr('Impossible de brancher l’analyse audio sur cette vidéo.') };
  }
  const g = graph;
  const samples: LevelSample[] = [];
  let timer: ReturnType<typeof setInterval> | undefined;
  return {
    ok: true,
    samples,
    start() {
      g.ctx.resume().catch(() => {});
      timer = setInterval(() => {
        if (video.paused || video.seeking || video.readyState < 3) return;
        g.an.getFloatTimeDomainData(g.buf);
        let sum = 0;
        for (const x of g.buf) sum += x * x;
        samples.push({ t: video.currentTime, v: Math.sqrt(sum / g.buf.length) });
        if (samples.length > MAX_SAMPLES) samples.shift();
      }, SAMPLE_MS);
    },
    stop() { clearInterval(timer); timer = undefined; },
    seconds() { return new Set(samples.map((s) => Math.floor(s.t))).size; },
  };
}
