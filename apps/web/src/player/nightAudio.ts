import { attachMediaGraph, mediaGraphOf, routableSource, type MediaGraph } from './nightPref';

export const NIGHT_WEB = { threshold: -32, knee: 14, ratio: 8, attack: 0.004, release: 0.25, makeup: 1.2 } as const;

export interface NightChain { input: AudioNode; output: AudioNode }

export function nightChain(ctx: BaseAudioContext): NightChain {
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = NIGHT_WEB.threshold;
  comp.knee.value = NIGHT_WEB.knee;
  comp.ratio.value = NIGHT_WEB.ratio;
  comp.attack.value = NIGHT_WEB.attack;
  comp.release.value = NIGHT_WEB.release;
  const makeup = ctx.createGain();
  makeup.gain.value = NIGHT_WEB.makeup;
  comp.connect(makeup);
  return { input: comp, output: makeup };
}

export class NightRoute {
  private chain: NightChain | null = null;
  on = false;

  constructor(private readonly ctx: BaseAudioContext, private readonly from: AudioNode, private readonly to: AudioNode) {
    from.connect(to);
  }

  set(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    const prev = on ? this.to : this.chain?.input;
    try { if (prev) this.from.disconnect(prev); } catch (_) {}
    if (on) {
      if (!this.chain) {
        this.chain = nightChain(this.ctx);
        this.chain.output.connect(this.to);
      }
      this.from.connect(this.chain.input);
    } else {
      this.from.connect(this.to);
    }
  }
}

export function nightRouteOf(graph: MediaGraph): { set(on: boolean): void } {
  if (!graph.night) graph.night = new NightRoute(graph.ctx, graph.src, graph.ctx.destination);
  return graph.night;
}

export async function ensureMediaGraph(video: HTMLMediaElement): Promise<MediaGraph | null> {
  const existing = mediaGraphOf(video);
  if (existing) return existing;
  const Ctx = globalThis.AudioContext || (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!routableSource(video.currentSrc || video.src, video.crossOrigin, globalThis.location?.href ?? '')) return null;
  let ctx: AudioContext;
  try { ctx = new Ctx({ latencyHint: 'playback' }); } catch (_) { return null; }
  try { await ctx.resume(); } catch (_) {}
  if (ctx.state !== 'running') { void ctx.close().catch(() => undefined); return null; }
  const again = mediaGraphOf(video);
  if (again) { void ctx.close().catch(() => undefined); return again; }
  try {
    return attachMediaGraph(video, ctx);
  } catch (_) {
    void ctx.close().catch(() => undefined);
    return null;
  }
}
