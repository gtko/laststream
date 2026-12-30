import { isOfflineView } from './offlinePlay';
import { playView } from './sessionPlay';
import { S } from './sessionState';
import { t as tr } from '../i18n';
import type { MpvEngine } from './engines';
import type { PlayerSession, PlayerUI } from './sessionTypes';

interface TickState { time: number; seeking?: boolean; buffering?: boolean; paused?: boolean; ended?: boolean; cacheTime?: number | null }

const REOPEN_WINDOW_MS = 600_000;
const TIME_JUMP_SEC = 3;
const REOPEN_MAX_COUNT = 3;
const REOPEN_MAX_MS = 30_000;
const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '[::1]'];

export function reopenEligible(p: PlayerSession | null): boolean {
  if (!p || !p.engine || p.engine.kind !== 'mpv') return false;
  if (typeof p.mediaUrl !== 'string' || !/^https?:\/\//i.test(p.mediaUrl)) return false;
  if (p.mediaProxied === true || isOfflineView(p.view)) return false;
  try { return !LOCAL_HOSTS.includes(new URL(p.mediaUrl).hostname); } catch (_) { return false; }
}

function nextPalier(p: PlayerSession, now: number): number {
  if (p.reopenLast !== undefined && now - p.reopenLast > REOPEN_WINDOW_MS) p.reopenCount = 0;
  const n = (p.reopenCount || 0) + 1;
  if (n > REOPEN_MAX_COUNT) { p.reopenLast = now; return 0; }
  p.reopenCount = n;
  p.reopenLast = now;
  return n === REOPEN_MAX_COUNT ? 2 : 1;
}

async function reloadSameLink(p: PlayerSession, now: number): Promise<void> {
  const eng = p.engine as MpvEngine;
  const s = p.subs;
  const audio = eng.audioTracks().find((t) => t.selected);
  const primary = s.native ? (s.swapped && s.native2 ? s.secondaryId : s.selectedId) : null;
  const secondary = s.native2 ? (s.swapped ? s.selectedId : s.secondaryId) : null;
  await eng.load({ url: p.mediaUrl, startAt: p.reopenFrom, backend: p.mpvBackend });
  if (audio) eng.setAudioTrack(audio.id);
  if (primary != null) eng.setSubtitleTrack(primary);
  const second = secondary != null && eng.supportsSecondary() ? secondary : null;
  if (second != null) eng.setSecondarySubtitleTrack(second);
  p.reopenTracks = { audio: audio ? audio.id : null, primary, second, at: now };
  if (p.slowLink) p.slowLink.reset(now);
}

export function reopenTracksEvent(p: PlayerSession | null, now = Date.now()): void {
  const want = p && p.reopenTracks;
  if (!want || !p.engine) return;
  if (now - want.at > REOPEN_MAX_MS) { p.reopenTracks = null; return; }
  const eng = p.engine as MpvEngine;
  const audios = eng.audioTracks();
  if (!audios.length) return;
  p.reopenTracks = null;
  const audio = audios.find((t) => t.selected);
  if (want.audio != null && (!audio || String(audio.id) !== String(want.audio))) eng.setAudioTrack(want.audio);
  if (want.primary != null) {
    const sub = eng.subtitleTracks().find((t) => t.selected);
    if (!sub || String(sub.id) !== String(want.primary)) eng.setSubtitleTrack(want.primary);
  }
  if (want.second != null) eng.setSecondarySubtitleTrack(want.second);
}

function endReopen(p: PlayerSession, now: number): void {
  p.reopening = false;
  p.reopenRestarted = false;
  if (p.watch) p.watch.reset(now);
}

function clearReopen(p: PlayerSession, time: number, now: number): void {
  if (!p.reopening) return;
  const at = p.reopenAt as number;
  const stale = p.reopenStale as number;
  const from = p.reopenFrom as number;
  if (now - at > REOPEN_MAX_MS) { endReopen(p, now); return; }
  if (!p.reopenRestarted) {
    if (time < stale - 1) p.reopenRestarted = true;
    return;
  }
  if (time > from + 1) endReopen(p, now);
}

export async function reopenLink(p: PlayerSession | null, now = Date.now()): Promise<number> {
  if (!p || !p.engine) return 0;
  const palier = nextPalier(p, now);
  if (palier === 0) return 0;
  const t = p.engine.state().time;
  Object.assign(p, { reopening: true, reopenAt: now, reopenStale: t, reopenFrom: palier === 1 ? Math.max(0, t - 2) : t, reopenRestarted: false });
  (S.ui as PlayerUI).toast(tr('Connexion lente, reconnexion…'), 3000);
  try {
    if (palier === 1) {
      await reloadSameLink(p, now);
    } else {
      p.tried = new Set();
      p.attempts = 0;
      await playView(p.view as NonNullable<typeof p.view>, t, { fresh: true });
    }
  } catch (_) {
    p.reopening = false;
  }
  return palier;
}

export function reopenTick(p: PlayerSession, st: TickState, now = Date.now()): Promise<number> | undefined {
  clearReopen(p, st.time, now);
  const seeking = !!st.seeking;
  const seekEnded = p.reopenSeeking === true && !seeking;
  p.reopenSeeking = seeking;
  const jumped = typeof p.reopenPos === 'number' && Math.abs(st.time - p.reopenPos) > TIME_JUMP_SEC;
  p.reopenPos = st.time;
  if (!reopenEligible(p) || !p.slowLink || p.reopening || p.reloading || p.failing || p.resumeTimer) return undefined;
  if (seekEnded || jumped) p.slowLink.seeked(now);
  const verdict = p.slowLink.tick(now, st.time, !!st.buffering, !!(st.paused || seeking || st.ended), st.cacheTime ?? null);
  return verdict === 'reopen' ? reopenLink(p, now) : undefined;
}
