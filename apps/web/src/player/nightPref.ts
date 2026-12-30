const NIGHT_KEY = 'laststream.player.night';

export function nightStored(): boolean {
  try { return globalThis.localStorage.getItem(NIGHT_KEY) === '1'; } catch (_) { return false; }
}

export function storeNight(on: boolean): void {
  try { globalThis.localStorage.setItem(NIGHT_KEY, on ? '1' : '0'); } catch (_) {}
}

export const mpvNightAf = (on: boolean): string => (on ? 'night' : '');

export function routableSource(src: string, crossOrigin: string | null, base: string): boolean {
  if (!src) return false;
  if (src.startsWith('blob:')) return true;
  try {
    const u = new URL(src, base);
    if (u.origin === new URL(base).origin) return true;
    return crossOrigin != null && (u.protocol === 'https:' || u.protocol === 'http:');
  } catch (_) {
    return false;
  }
}

export interface MediaGraph {
  ctx: AudioContext;
  src: MediaElementAudioSourceNode;
  night: { set(on: boolean): void } | null;
}

type GraphVideo = HTMLMediaElement & { _lsAudioGraph?: MediaGraph };

export function mediaGraphOf(video: HTMLMediaElement): MediaGraph | null {
  return (video as GraphVideo)._lsAudioGraph ?? null;
}

export function attachMediaGraph(video: HTMLMediaElement, ctx: AudioContext): MediaGraph {
  const src = ctx.createMediaElementSource(video);
  src.connect(ctx.destination);
  const graph: MediaGraph = { ctx, src, night: null };
  (video as GraphVideo)._lsAudioGraph = graph;
  video.addEventListener('play', () => { if (ctx.state !== 'running') void ctx.resume().catch(() => undefined); });
  return graph;
}

const refused = new Set<string>();

function hostOf(url: string): string {
  try { return new URL(url, globalThis.location ? location.href : undefined).host; } catch (_) { return ''; }
}

export const corsRefused = (url: string): boolean => refused.has(hostOf(url));

export function refuseCors(url: string): void {
  const h = hostOf(url);
  if (h) refused.add(h);
}
