import type { Note } from '../data/socialV2Api';
import type { MissedSummary } from '../data/socialV3Api';
import type { CinemaMenu } from './cinemaView';
import type { VideoWithTracks } from './engineTypes';
import type { GestureKind } from './gestures';
import type { MiniLayout, MiniState, Rect } from './mini';
import type { NoteCluster, NoteKind } from './notesTimeline';
import type { ReactPanel } from './notesView';

export type { MissedSummary };
export type CinemaModel = Parameters<CinemaMenu['open']>[0];
export type ReactOpts = Parameters<ReactPanel['open']>[1];

export interface PlayerUIHandlers {
  action(act: string, data?: unknown): void;
  seekTo(t: number): void;
  setVolume(v: number): void;
  deviceLevel(kind: GestureKind): Promise<number | null> | number | null;
  setDeviceLevel(kind: GestureKind, v: number): void;
  canBrightness?(): boolean;
  panelData(name: string): unknown;
  panelOpened(name: string): void;
  panelClosed?(name: string): void;
  thumb?(t: number): void;
  thumbCancel?(): void;
  miniState: MiniState;
  miniLayout(video: Rect | null, layout: MiniLayout | null): void;
  react(r: { pos: number; kind: NoteKind; body: string; also?: string }): void;
  myPid(): string | null;
  editNote(id: string, kind: NoteKind, body: string): void;
  deleteNote(id: string): void;
  markSend(kind: string, start: number, end: number): Promise<boolean>;
  cinema(kind: string, v: unknown): void;
}

export interface UiPlayState {
  time: number;
  duration: number;
  paused: boolean;
  buffered: number[][];
  volume: number;
  muted: boolean;
  buffering?: boolean;
  soundWait?: boolean;
  fullscreen?: boolean;
  pip?: boolean;
}

export interface UiMark { kind: string; from: number; to: number }
export interface UiChapter { from: number; to: number; label: string; quote?: string }
export interface LoadingExtra { logo?: string; backdrop?: string; episode?: string; source?: string; steps?: string[]; step?: number; cancel?: boolean; slow?: boolean }
export interface ErrorAction { act: string; label: string }
export interface PauseInfo { logo?: string; title: string; episode?: string; synopsis?: string; backdrop?: string }
export interface HeatBar { h: number; level: number }
export interface FriendChip { initial: string; color: string; name: string; more: number; pos: number }
export interface CastingInfo { label: string; time: number; duration: number; paused: boolean; backdrop?: string }
export interface NextCard { title: string; still?: string; countdown: number | null; ratio: number; kicker?: string; playLabel?: string; note?: string; late?: boolean }
export interface CueStyle { background: string; color: string; position: number; size: number }
export interface UiLink { label: string; href: string }
export interface ToastAction { label: string; run(): void }
export type { Note, NoteCluster };
export type UiVideo = VideoWithTracks & { webkitEnterFullscreen?(): void; autoPictureInPicture?: boolean };
