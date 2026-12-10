/* Types de l'interface du lecteur (ui.ts) : gestionnaires fournis par la session et formes des données affichées. */
import type { Note } from '../data/socialV2Api';
import type { MissedSummary } from '../data/socialV3Api';
import type { CinemaMenu } from './cinemaView';
import type { VideoWithTracks } from './engineTypes';
import type { GestureKind } from './gestures';
import type { MiniLayout, MiniState, Rect } from './mini';
import type { NoteCluster, NoteKind } from './notesTimeline';
import type { ReactPanel } from './notesView';

export type { MissedSummary };
/** Modèle du menu « Mode cinéma ». */
export type CinemaModel = Parameters<CinemaMenu['open']>[0];
/** Options du popover « Réagir ici ». */
export type ReactOpts = Parameters<ReactPanel['open']>[1];

/** Gestionnaires `h` : toute la logique de lecture est côté session (sessionUi.ts). */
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

/** État du moteur lu par la barre (voir engines.ts). */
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

/** Segment marqué sur la barre (fractions de la durée). */
export interface UiMark { kind: string; from: number; to: number }
/** Chapitre automatique (LAST-1737) : fractions de la durée, nom et réplique. */
export interface UiChapter { from: number; to: number; label: string; quote?: string }
/** Chargeur : logo, fond, épisode, source, étapes. */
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
/** Vidéo du lecteur : pistes audio et extensions WebKit / image dans l'image quand le navigateur les a. */
export type UiVideo = VideoWithTracks & { webkitEnterFullscreen?(): void; autoPictureInPicture?: boolean };
