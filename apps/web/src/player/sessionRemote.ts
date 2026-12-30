import { S, headingFor, nextRef } from './sessionState';
import { allSubtitleTracks } from './sessionTracks';
import { onAction, seekTo } from './sessionActions';
import { activeSkip } from './skip';
import { stepVolume } from './keys';
interface RemoteTrack { id: string; label: string; on: boolean }
interface RemoteSnapshot {
  title: string; sub: string; ready: boolean; paused: boolean; time: number; dur: number; vol: number; muted: boolean;
  audio: RemoteTrack[]; subs: RemoteTrack[]; canNext: boolean; canSkip: boolean;
}

type RemoteCommand = { a: string; [k: string]: unknown };
interface TrackLike { id?: unknown; label?: unknown; title?: unknown; lang?: unknown; selected?: unknown }

const label = (t: TrackLike): string => String(t.label || t.title || t.lang || '?').slice(0, 80);

export function remoteSnapshot(): RemoteSnapshot | null {
  const p = S.P;
  if (!p) return null;
  const [title, sub] = headingFor(p);
  const eng = p.view && p.engine ? p.engine : null;
  const st = eng ? eng.state() : null;
  const audio = eng ? eng.audioTracks().map((t: TrackLike) => ({ id: String(t.id), label: label(t), on: !!t.selected })) : [];
  const subs = eng ? allSubtitleTracks().map((t: TrackLike) => ({ id: String(t.id), label: label(t), on: !!t.selected })) : [];
  return {
    title: String(title || '').slice(0, 200),
    sub: String(sub || '').slice(0, 200),
    ready: !!st,
    paused: st ? !!st.paused : true,
    time: st ? Math.round(st.time || 0) : 0,
    dur: st ? Math.round(st.duration || 0) : 0,
    vol: st ? Math.round((st.volume ?? 1) * 100) / 100 : 1,
    muted: st ? !!st.muted : false,
    audio,
    subs,
    canNext: !!nextRef(),
    canSkip: !!(st && activeSkip(p.segments, st.time)),
  };
}

export function remoteControl(c: RemoteCommand): boolean {
  const p = S.P;
  if (!p) return false;
  const eng = p.view && p.engine ? p.engine : null;
  const st = eng ? eng.state() : null;
  switch (c.a) {
    case 'toggle': onAction('toggle-play'); return true;
    case 'play': if (st && st.paused) onAction('toggle-play'); return true;
    case 'pause': if (st && !st.paused) onAction('toggle-play'); return true;
    case 'seek': if (st) seekTo(Math.min(st.duration || Infinity, Math.max(0, st.time + (c.by as number)))); return true;
    case 'seekTo': seekTo(c.t as number); return true;
    case 'vol': if (eng) { eng.setMuted(false); eng.setVolume(stepVolume(c.v as number, 0)); } return true;
    case 'mute': if (eng) eng.setMuted(c.on as boolean); return true;
    case 'audio': onAction('audio', { id: c.id as string }); return true;
    case 'sub': onAction('sub', { id: c.id as string }); return true;
    case 'next': onAction('next'); return true;
    case 'skip': onAction('skip'); return true;
    case 'stop': onAction('close'); return true;
    default: return false;
  }
}
