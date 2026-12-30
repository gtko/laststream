import type { AudioSample, InputAudioTrack } from 'mediabunny';
import { ByteSource, type FetchRange } from '../thumbs/bytes';
import { val as v } from './num';

export const TARGET_RATE = 16000;

export interface AudioReader {
  size: number;
  duration: number;
  startTime: number;
  read(start: number, end: number, signal?: AbortSignal): Promise<{ data: Float32Array; rate: number }>;
  close(): void;
}

const ISO3: Record<string, string> = { eng: 'en', fre: 'fr', fra: 'fr', spa: 'es', ger: 'de', deu: 'de', ita: 'it', por: 'pt', dut: 'nl', nld: 'nl', jpn: 'ja', kor: 'ko', rus: 'ru', chi: 'zh', zho: 'zh' };
export function langKey(code: string | undefined | null): string {
  const c = (code ?? '').toLowerCase().split(/[-_]/)[0] ?? '';
  return ISO3[c] ?? c;
}

async function pickTrack(tracks: InputAudioTrack[], lang: string): Promise<InputAudioTrack | null> {
  const want = langKey(lang);
  const ok: InputAudioTrack[] = [];
  for (const t of tracks) if (await t.canDecode().catch(() => false)) ok.push(t);
  return ok.find((t) => want && langKey(t.languageCode) === want) ?? ok[0] ?? null;
}

export function monoOf(sample: Pick<AudioSample, 'numberOfFrames' | 'numberOfChannels' | 'copyTo'>): Float32Array {
  const n = sample.numberOfFrames;
  const ch = sample.numberOfChannels;
  const plane = new Float32Array(n);
  if (ch >= 6) {
    sample.copyTo(plane, { planeIndex: 2, format: 'f32-planar' });
    return plane;
  }
  const out = new Float32Array(n);
  for (let c = 0; c < ch; c++) {
    sample.copyTo(plane, { planeIndex: c, format: 'f32-planar' });
    for (let i = 0; i < n; i++) out[i] = v(out, i) + v(plane, i) / ch;
  }
  return out;
}

export function resample(x: Float32Array, rate: number, target = TARGET_RATE): Float32Array {
  if (rate === target) return x;
  const ratio = rate / target;
  const n = Math.floor(x.length / ratio);
  const out = new Float32Array(n);
  const cutoff = Math.min(1, target / rate) * 0.9;
  const span = Math.ceil(8 * ratio);
  const width = 2 * span + 1;
  const PHASES = 64;
  const kernel = new Float32Array(PHASES * width);
  for (let p = 0; p < PHASES; p++) {
    let sum = 0;
    for (let k = 0; k < width; k++) {
      const d = k - span - p / PHASES;
      const x0 = d * cutoff;
      const sinc = x0 === 0 ? 1 : Math.sin(Math.PI * x0) / (Math.PI * x0);
      const w = 0.5 + 0.5 * Math.cos((Math.PI * d) / (span + 1));
      kernel[p * width + k] = sinc * w;
      sum += sinc * w;
    }
    for (let k = 0; k < width; k++) kernel[p * width + k] = v(kernel, p * width + k) / sum;
  }
  for (let j = 0; j < n; j++) {
    const pos = j * ratio;
    const c = Math.floor(pos);
    const row = Math.min(PHASES - 1, Math.round((pos - c) * PHASES)) * width;
    let acc = 0;
    const base = c - span;
    if (base >= 0 && base + width <= x.length) {
      for (let k = 0; k < width; k++) acc += v(x, base + k) * v(kernel, row + k);
    } else {
      for (let k = 0; k < width; k++) { const i = base + k; if (i >= 0 && i < x.length) acc += v(x, i) * v(kernel, row + k); }
    }
    out[j] = acc;
  }
  return out;
}

const BLOCK = 512 * 1024;
const MAX_BLOCKS = 96;

export function blockCachedRange(fetchRange: FetchRange, block = BLOCK, maxBlocks = MAX_BLOCKS): FetchRange {
  const blocks = new Map<number, Promise<{ data: Uint8Array; total: number | null }>>();
  let total: number | null = null;
  const get = (k: number, signal?: AbortSignal): Promise<{ data: Uint8Array; total: number | null }> => {
    let hit = blocks.get(k);
    if (hit) { blocks.delete(k); blocks.set(k, hit); return hit; }
    hit = fetchRange(k * block, k * block + block - 1, signal);
    hit.catch(() => blocks.delete(k));
    blocks.set(k, hit);
    while (blocks.size > maxBlocks) blocks.delete(blocks.keys().next().value as number);
    return hit;
  };
  return async (start, end, signal) => {
    const parts: Uint8Array[] = [];
    for (let k = Math.floor(start / block); k <= Math.floor(end / block); k++) {
      const r = await get(k, signal);
      if (r.total !== null) total = r.total;
      const from = Math.max(0, start - k * block);
      const to = Math.min(r.data.length, end - k * block + 1);
      if (from < to) parts.push(r.data.subarray(from, to));
      if (r.data.length < block) break;
    }
    const [only] = parts;
    if (parts.length === 1 && only) return { data: only, total };
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return { data: out, total };
  };
}

export async function openAudio(fetchRange: FetchRange, lang: string, signal?: AbortSignal): Promise<AudioReader> {
  const source = new ByteSource(blockCachedRange(fetchRange), { maxChunk: BLOCK * 4 });
  await source.open(signal);
  const size = source.size;
  if (size === null) throw new Error('audio_size_unknown');
  const { ALL_FORMATS, AudioSampleSink, CustomSource, Input } = await import('mediabunny');
  const input = new Input({
    source: new CustomSource({
      getSize: () => size,
      read: async (start, end) => {
        signal?.throwIfAborted();
        return source.read(start, end - start, signal);
      },
      prefetchProfile: 'network',
    }),
    formats: ALL_FORMATS,
  });
  const tracks = await input.getAudioTracks();
  if (tracks.some((t) => t.codec === 'ac3' || t.codec === 'eac3')) {
    try {
      const { registerAc3Decoder } = await import('@mediabunny/ac3');
      registerAc3Decoder();
    } catch {}
  }
  const track = await pickTrack(tracks, lang);
  if (!track) throw new Error('audio_codec');
  const sink = new AudioSampleSink(track);
  let duration = 0;
  try { duration = await input.computeDuration(); } catch {}
  let startTime = 0;
  try { startTime = Math.max(0, await track.getFirstTimestamp()); } catch {}
  return {
    size,
    duration: Number.isFinite(duration) ? duration : 0,
    startTime,
    async read(start, end, sig) {
      const parts: Float32Array[] = [];
      let rate = 0;
      let first = NaN;
      for await (const sample of sink.samples(start, end)) {
        try {
          sig?.throwIfAborted();
          if (!rate) rate = sample.sampleRate;
          if (Number.isNaN(first)) first = sample.timestamp;
          parts.push(monoOf(sample));
        } finally {
          sample.close();
        }
      }
      if (!rate) return { data: new Float32Array(0), rate: TARGET_RATE };
      const total = parts.reduce((n, p) => n + p.length, 0);
      const all = new Float32Array(total);
      let o = 0;
      for (const p of parts) { all.set(p, o); o += p.length; }
      const skip = Math.max(0, Math.round((start - first) * rate));
      const keep = Math.round((end - start) * rate);
      return { data: all.subarray(skip, Math.min(all.length, skip + keep)), rate };
    },
    close() { input.dispose(); },
  };
}
