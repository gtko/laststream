import type { VideoCodec } from './codec';

export interface VideoInfo {
  container: 'mp4' | 'mkv';
  codec: VideoCodec;
  codecString: string;
  description: Uint8Array;
  width: number;
  height: number;
  duration: number;
}

export interface KeyframeRef {
  offset: number;
  size: number | null;
  timestamp: number;
}

export interface VideoIndex {
  info: VideoInfo;
  keyframeAt(time: number, signal?: AbortSignal): Promise<KeyframeRef | null>;
  readSample(ref: KeyframeRef, signal?: AbortSignal): Promise<Uint8Array | null>;
  readonly keyframeCount: number;
}
