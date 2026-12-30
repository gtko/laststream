import { urlRangeSource } from '../../relay/sources';
import { rememberRange } from '../../sources/hostRange';
import type { RangeReader } from '../../relay/player/types';
import type { MediaCaps } from '../server';
import { WebAudioFallback, type FallbackOptions, type VideoLike } from './engine';
import { NOTE_STALLED, chooseAudioPlan, chooseAudioPlanBlind, probeRange, type AudioPlan, type RangeProbe } from './policy';
import { inspectAudio, type InspectedAudio } from './source';

export interface PrepareInput {
  video: VideoLike;
  url: string;
  caps: Pick<MediaCaps, 'audioCodecs' | 'dolbyNative'>;
  web: boolean;
  hls: boolean;
  nameCodec: string | null;
  signal?: AbortSignal;
  engineOptions?: FallbackOptions;
}

const HEADER_TIMEOUT_MS = 10_000;

export interface PrepareDeps {
  headerTimeoutMs?: number;
  probeRange?: (url: string, signal?: AbortSignal) => Promise<RangeProbe>;
  reader?: (url: string) => RangeReader;
  inspect?: (reader: RangeReader) => Promise<InspectedAudio>;
  createEngine?: (video: VideoLike, audio: InspectedAudio, opts?: FallbackOptions) => WebAudioFallback;
}

export interface PreparedAudio {
  plan: AudioPlan;
  codec: string | null;
  engine: WebAudioFallback | null;
  range: RangeProbe | null;
  escalate(): Promise<{ plan: AudioPlan; engine: WebAudioFallback | null }>;
  dispose(): void;
}

const defaultEngine = (video: VideoLike, audio: InspectedAudio, opts?: FallbackOptions): WebAudioFallback =>
  new WebAudioFallback(video, audio.createSource(), audio.info?.sampleRate || 48000, opts);

export async function prepareWebAudio(input: PrepareInput, deps: PrepareDeps = {}): Promise<PreparedAudio> {
  const none = (plan: AudioPlan, range: RangeProbe | null = null): PreparedAudio => ({ plan, codec: null, engine: null, range, escalate: async () => ({ plan, engine: null }), dispose: () => undefined });
  if (!input.web || input.hls || !/^https?:\/\//i.test(input.url)) return none({ mode: 'none' });

  const probe = deps.probeRange ?? ((u, s) => probeRange(u, undefined, undefined, s));
  const range = await probe(input.url, input.signal);
  if (input.signal?.aborted) return none({ mode: 'none' }, range);
  rememberRange(input.url, range === 'ok');

  const blind = (): AudioPlan => {
    const n = input.nameCodec;
    if (n && !input.caps.audioCodecs.includes(n)) return chooseAudioPlanBlind(n);
    return { mode: 'native' };
  };
  const blindForced = (): AudioPlan => chooseAudioPlanBlind(input.nameCodec);

  if (range !== 'ok') {
    return { plan: blind(), codec: null, engine: null, range, escalate: async () => ({ plan: blindForced(), engine: null }), dispose: () => undefined };
  }

  let inspected: InspectedAudio;
  try {
    const reader = (deps.reader ?? ((u: string) => urlRangeSource({ url: u })))(input.url);
    const pending = (deps.inspect ?? ((r: RangeReader) => inspectAudio(r)))(reader);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), deps.headerTimeoutMs ?? HEADER_TIMEOUT_MS); });
    const first = await Promise.race([pending, late]).finally(() => clearTimeout(timer));
    if (first === 'late') {
      void pending.then((i) => i.close(), () => undefined);
      return none({ mode: 'stalled', note: NOTE_STALLED }, range);
    }
    inspected = first;
  } catch {
    return none({ mode: 'native' }, range);
  }
  if (input.signal?.aborted) { inspected.close(); return none({ mode: 'none' }, range); }

  const codec = inspected.info?.codec ?? null;
  const decide = (nativeSilent: boolean): AudioPlan => chooseAudioPlan({
    web: input.web, hls: input.hls, url: input.url, codec, container: inspected.info?.container ?? '', caps: input.caps,
    appCanDecode: inspected.canDecode, range, nativeSilent,
  });
  let engine: WebAudioFallback | null = null;
  const build = (): WebAudioFallback => {
    engine ??= (deps.createEngine ?? defaultEngine)(input.video, inspected, input.engineOptions);
    return engine;
  };
  const plan = decide(false);
  if (plan.mode === 'app') build();
  else if (plan.mode !== 'native') inspected.close();
  return {
    plan, codec, engine, range,
    async escalate() {
      const p = decide(true);
      if (p.mode === 'app') return { plan: p, engine: build() };
      return { plan: p, engine: null };
    },
    dispose() {
      if (engine) engine.destroy();
      else inspected.close();
    },
  };
}
