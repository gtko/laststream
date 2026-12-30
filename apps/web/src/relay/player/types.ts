export interface RangeReader {
  size(): Promise<number>;
  read(start: number, end: number): Promise<Uint8Array>;
  bytesStats?(): ByteSourceStats;
}

export interface ByteSourceStats {
  bytesFromHost: number;
  bytesFromPeers: number;
}

export interface VideoTrackInfo {
  codec: string;
  codecString: string;
  description?: Uint8Array;
  width: number;
  height: number;
}

export interface AudioTrackInfo {
  codec: string;
  codecString: string;
  sampleRate: number;
  numberOfChannels: number;
  description?: Uint8Array;
}

export interface MediaInfo {
  container: string;
  duration: number;
  video: VideoTrackInfo | null;
  audio: AudioTrackInfo | null;
}

export type SupportResult =
  | { ok: true; reason: null; codec: null }
  | { ok: false; reason: string; codec: string };

export type PlaybackPlan =
  | { kind: 'native'; withoutAudio?: boolean; note?: string; audioDecoder?: 'ac3' }
  | { kind: 'unsupported'; message: string };

export interface PlayerState {
  playing: boolean;
  position: number;
  duration: number;
}

export interface RoomState {
  playing: boolean;
  position: number;
  at: number;
}

export interface PlayerStats {
  videoCodec: string | null;
  audioCodec: string | null;
  decodedFrames: number;
  droppedFrames: number;
  audioChunks: number;
  queuedFrames: number;
  audioAheadSec: number;
  lastDriftSec: number;
  seeks: number;
}

export interface GuestStats {
  bytesFromHost: number;
  bytesFromPeers: number;
  videoCodec: string | null;
  audioCodec: string | null;
  bufferAhead: number;
  decodedAhead: number;
}

export interface PlayerCallbacks {
  onUserPlay?: (position: number) => void;
  onUserPause?: (position: number) => void;
  onUserSeek?: (position: number) => void;
  onStats?: (stats: PlayerStats) => void;
  onBuffer?: (ahead: number) => void;
  onError?: (error: Error) => void;
  onEnded?: () => void;
}
