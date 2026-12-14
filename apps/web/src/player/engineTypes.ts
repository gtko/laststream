/* Types des moteurs de lecture (engines.ts) : messages de la coque mpv, évènements du lecteur natif, pistes du `<video>`. */
import type { NativeTrack } from './native';
import type { MpvTrack, ShellTransport } from './shell';

export type { PictureProfile } from './picture';
export type { PictureLayer } from './picture/glPicture';
export type { WebAudioFallback } from './webaudio/engine';

/** Piste audio d'un `<video>` (Safari) : absente des types du DOM. */
export interface VideoAudioTrack { language: string; label: string; enabled: boolean }
/** `<video>` avec sa liste de pistes audio, quand le navigateur l'expose. */
export type VideoWithTracks = HTMLVideoElement & { audioTracks?: ArrayLike<VideoAudioTrack> & { addEventListener?(ev: string, fn: EventListener): void } };
/** Liaison avec la coque vue par mpv : envoi et écoute ; `info` / `kind` absents des fausses coques de test. */
export type MpvIpc = Pick<ShellTransport, 'send' | 'on'> & Partial<Pick<ShellTransport, 'info' | 'kind'>>;
/** Écouteur d'évènement d'un moteur : chaque évènement a ses propres arguments. */
export interface Listener { (...a: never[]): unknown }
/** Message de la coque (propriété observée, évènement de fin, première image). */
export type ShellArgs = { name?: string; data?: unknown; error?: { message?: string } | string; reason?: string; loadId?: unknown; ready?: boolean } | null | undefined;
/** Propriétés observées de mpv (noms de mpv), plus celles posées par la page. */
export interface MpvProps { 'time-pos': number; duration: number; pause: boolean; volume: number; mute: boolean | string | number; speed: number; 'paused-for-cache': boolean; seeking: boolean; 'demuxer-cache-time': number; 'track-list': MpvTrack[]; aid: number | null; sid: number | null; 'video-params'?: unknown; [name: string]: unknown }
/** Données d'un évènement du lecteur natif (champs selon l'évènement ; `loadId` absent d'un APK ancien). */
export interface NativeData { loadId?: unknown; position?: unknown; duration?: unknown; paused?: unknown; buffering?: unknown; rate?: unknown; suspended?: unknown; audio?: NativeTrack[]; subs?: NativeTrack[]; code?: string; mini?: boolean; enabled?: unknown; [k: string]: unknown }
/** Écouteur d'un évènement du lecteur natif. */
interface NativeHandler { (d: NativeData | undefined): void }
/** Plugin natif vu par ses écouteurs : tous les évènements, avec ou sans `loadId`. */
export interface NativeListen { addListener(ev: string, fn: NativeHandler): Promise<unknown> }
/** État relayé par le natif, interpolé entre deux évènements. */
export interface NativeState { time: number; at: number; duration: number; paused: boolean; buffering: boolean; rate: number; suspended?: boolean }
