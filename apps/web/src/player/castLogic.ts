import { shouldSave } from './progress';
import { t as tr } from '../i18n';

export const CAST_REFUSED = {
  local: tr('Ce fichier est lu depuis cet appareil : le Chromecast ne peut pas y accéder.'),
  proxied: tr('Cette source passe par notre serveur : le Chromecast ne peut pas la lire. Essaie une autre source.'),
  loopback: tr('Cette source n’est joignable que depuis cet appareil : le Chromecast ne peut pas la lire.'),
  scheme: tr('Ce lien ne peut pas être envoyé au Chromecast.'),
} as const;

const RISKY = /\.(mkv|avi|wmv|flv)$/i;
export const CAST_RISKY_NOTE = tr('Format peu courant sur Chromecast : l’image ou le son peuvent manquer.');

export type CastTarget =
  | { ok: true; url: string; contentType: string; warn: string }
  | { ok: false; reason: string };

export interface CastSourceInfo {
  url: string;
  proxied?: boolean;
  offline?: boolean;
  serverBase?: string;
}

export function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || h === '0.0.0.0' || /^127(\.\d{1,3}){3}$/.test(h);
}

export function castContentType(url: string): string {
  let path = url;
  try { path = new URL(url).pathname; } catch {}
  const ext = (/\.([a-z0-9]+)$/i.exec(path)?.[1] || '').toLowerCase();
  if (ext === 'm3u8') return 'application/x-mpegURL';
  if (ext === 'mpd') return 'application/dash+xml';
  if (ext === 'webm') return 'video/webm';
  if (ext === 'mkv') return 'video/x-matroska';
  return 'video/mp4';
}

const originOf = (u: string): string => { try { return new URL(u).origin; } catch { return ''; } };

export function castTarget(src: CastSourceInfo): CastTarget {
  if (src.offline) return { ok: false, reason: CAST_REFUSED.local };
  if (src.proxied) return { ok: false, reason: CAST_REFUSED.proxied };
  let u: URL;
  try { u = new URL(src.url); } catch { return { ok: false, reason: /^(blob|data|file):/i.test(src.url) ? CAST_REFUSED.local : CAST_REFUSED.scheme }; }
  if (u.protocol === 'blob:' || u.protocol === 'data:' || u.protocol === 'file:') return { ok: false, reason: CAST_REFUSED.local };
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, reason: CAST_REFUSED.scheme };
  if (isLoopbackHost(u.hostname)) return { ok: false, reason: CAST_REFUSED.loopback };
  const server = src.serverBase ? originOf(src.serverBase) : '';
  if (server && u.origin === server) return { ok: false, reason: CAST_REFUSED.proxied };
  return { ok: true, url: u.href, contentType: castContentType(u.href), warn: RISKY.test(u.pathname) ? CAST_RISKY_NOTE : '' };
}

export function castStartPosition(localTime: number, saved: { position: number; duration: number } | null | undefined, duration = 0): number {
  const dur = duration > 0 ? duration : saved && saved.duration > 0 ? saved.duration : 0;
  const clamp = (t: number) => (dur > 0 ? Math.min(t, Math.max(0, dur - 5)) : t);
  if (Number.isFinite(localTime) && localTime > 1) return clamp(localTime);
  if (saved && Number.isFinite(saved.position) && saved.position > 1) return clamp(saved.position);
  return 0;
}

export interface RemoteState {
  time: number;
  duration: number;
  paused: boolean;
}

export function createCastProgress(save: (time: number, duration: number) => void, now: () => number = Date.now) {
  let lastSave = 0;
  let wasPaused = false;
  let last: RemoteState | null = null;
  const write = (s: RemoteState, force: boolean) => {
    if (!(s.time > 1) || !shouldSave(now(), lastSave, force, s.duration)) return false;
    lastSave = now();
    save(s.time, s.duration);
    return true;
  };
  return {
    update(s: RemoteState): boolean {
      last = s;
      const pausedNow = s.paused && !wasPaused;
      wasPaused = s.paused;
      if (s.paused) return pausedNow ? write(s, true) : false;
      return write(s, false);
    },
    flush(): boolean { return last ? write(last, true) : false; },
    last: (): RemoteState | null => last,
  };
}

export const castingLabel = (device: string): string => tr('Lecture sur') + ' ' + (device.trim() || tr('le Chromecast'));
