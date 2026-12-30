import type { NativeTrack } from './native';
import type { MpvTrack, ShellTransport } from './shell';

export type { PictureProfile } from './picture';
export type { PictureLayer } from './picture/glPicture';
export type { WebAudioFallback } from './webaudio/engine';

export interface VideoAudioTrack { language: string; label: string; enabled: boolean }
export type VideoWithTracks = HTMLVideoElement & { audioTracks?: ArrayLike<VideoAudioTrack> & { addEventListener?(ev: string, fn: EventListener): void } };
export type MpvIpc = Pick<ShellTransport, 'send' | 'on'> & Partial<Pick<ShellTransport, 'info' | 'kind'>>;
export interface Listener { (...a: never[]): unknown }
export type ShellArgs = { name?: string; data?: unknown; error?: { message?: string } | string; reason?: string; loadId?: unknown; ready?: boolean } | null | undefined;
export interface MpvProps { 'time-pos': number; duration: number; pause: boolean; volume: number; mute: boolean | string | number; speed: number; 'paused-for-cache': boolean; seeking: boolean; 'demuxer-cache-time': number; 'track-list': MpvTrack[]; aid: number | null; sid: number | null; 'video-params'?: unknown; [name: string]: unknown }
export interface NativeData { loadId?: unknown; position?: unknown; duration?: unknown; paused?: unknown; buffering?: unknown; rate?: unknown; suspended?: unknown; audio?: NativeTrack[]; subs?: NativeTrack[]; code?: string; mini?: boolean; enabled?: unknown; [k: string]: unknown }
interface NativeHandler { (d: NativeData | undefined): void }
export interface NativeListen { addListener(ev: string, fn: NativeHandler): Promise<unknown> }
export interface NativeState { time: number; at: number; duration: number; paused: boolean; buffering: boolean; rate: number; suspended?: boolean }
