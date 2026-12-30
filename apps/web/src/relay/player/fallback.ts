import { isAc3Codec, loadAc3Decoder, type Ac3Loader } from './ac3';
import { checkSupport, type CodecEnv, type TrackSet } from './detect';
import type { PlaybackPlan, SupportResult } from './types';

export type { TrackSet } from './detect';

interface FallbackContext {
  tracks: TrackSet;
  support: Extract<SupportResult, { ok: false }>;
}

export type FallbackHandler = (ctx: FallbackContext) => PlaybackPlan | null | Promise<PlaybackPlan | null>;

const handlers: FallbackHandler[] = [];

export function registerFallback(handler: FallbackHandler): () => void {
  handlers.push(handler);
  return () => {
    const i = handlers.indexOf(handler);
    if (i >= 0) handlers.splice(i, 1);
  };
}

export const AUDIO_UNSUPPORTED_NOTE = 'Son non pris en charge par ce navigateur';

export function unsupportedMessage(codec: string): string {
  const detail = codec ? ` (codec ${codec})` : '';
  return `Format non pris en charge dans ce navigateur${detail}.`;
}

export async function resolvePlayback(
  tracks: TrackSet,
  env?: CodecEnv,
  loadAc3: Ac3Loader = loadAc3Decoder,
): Promise<PlaybackPlan> {
  const support = await checkSupport(tracks, env);
  if (support.ok) return { kind: 'native' };
  for (const handler of [...handlers]) {
    const plan = await handler({ tracks, support });
    if (plan) return plan;
  }
  const rest = tracks.audio ? await checkSupport({ video: tracks.video, audio: null }, env) : null;
  if (tracks.audio && isAc3Codec(tracks.audio.codec) && (tracks.video ? rest?.ok : true)) {
    try {
      await loadAc3();
      return { kind: 'native', audioDecoder: 'ac3' };
    } catch {
    }
  }
  if (tracks.video && tracks.audio && rest?.ok) {
    return { kind: 'native', withoutAudio: true, note: AUDIO_UNSUPPORTED_NOTE };
  }
  return { kind: 'unsupported', message: unsupportedMessage(support.codec) };
}
