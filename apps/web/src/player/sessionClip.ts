import { activeCue } from './subs';
import { directFetchRange } from '../thumbs/direct';
import { createRangeFetch, nativeKind, parseDebridUrl, publicHttpsHost } from '../sources/debrid/http';
import { loadAc3Decoder } from '../relay/player/ac3';
import { isCasting } from './sessionCast';
import { seekTo } from './sessionActions';
import { S } from './sessionState';
import { t as tr } from '../i18n';
import type { FetchRange } from '../thumbs/bytes';
import type { PlayerEngine, PlayerSession, PlayerUI } from './sessionTypes';
import { unlockFeature } from '../data/features';

type RangeFetchFn = ReturnType<typeof createRangeFetch>;

const clipSupported = () => typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined';

function clipUrlOf(p: PlayerSession | null): string | null {
  if (!p || !p.view || !p.engine || (p.local && !String(p.local.id || '').startsWith('demo:')) || !p.mediaUrl) return null;
  if (p.choice && p.choice.engine === 'external') return null;
  let u;
  try { u = new URL(p.mediaUrl, location.href); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (/\.m3u8$/i.test(u.pathname)) return null;
  return u.href;
}

export function canClip(p: PlayerSession | null): boolean {
  if (!clipSupported() || isCasting() || !clipUrlOf(p)) return false;
  const d = ((p as PlayerSession).engine as PlayerEngine).state().duration;
  return Number.isFinite(d) && d > 0;
}

function clipUrlsOf(p: PlayerSession): string[] {
  const out: string[] = [];
  const first = clipUrlOf(p);
  if (first) out.push(first);
  const orig = p.view && p.view.stream && typeof p.view.stream.url === 'string' ? p.view.stream.url : '';
  if (orig && !out.includes(orig) && /^https?:\/\//i.test(orig)) out.push(orig);
  return out;
}

let rangeHttp: RangeFetchFn | null = null;
function readerFor(url: string): FetchRange {
  if (parseDebridUrl(url) || publicHttpsHost(url)) {
    if (!rangeHttp) rangeHttp = createRangeFetch({}, { publicHosts: true });
    return directFetchRange(url, rangeHttp);
  }
  return directFetchRange(url, (u, init) => fetch(u, init));
}

function fetchRangeOf(urls: string[]): FetchRange {
  let idx = 0;
  let locked = false;
  let firstErr: unknown = null;
  return async (start, end, signal) => {
    for (;;) {
      try {
        const r = await readerFor(urls[idx] as string)(start, end, signal);
        locked = true;
        return r;
      } catch (err) {
        if (signal && signal.aborted) throw err;
        if (firstErr === null) firstErr = err;
        if (locked || idx >= urls.length - 1) throw (locked ? err : clipReadError(firstErr));
        idx += 1;
      }
    }
  };
}

function clipReadError(err: unknown): unknown {
  const e = err as { code?: unknown; message?: unknown; name?: unknown } | null;
  const msg = String((e && (e.code || e.message)) || err || '');
  const network = /network|timeout|Failed to fetch|NetworkError|Load failed|host_not_allowed/i.test(msg) || (e && e.name === 'TypeError');
  if (network && nativeKind() === null) return new Error('clip_blocked');
  return err;
}

function subtitleSnapshot(p: PlayerSession): ((t: number) => string | null) | null {
  const s = p.subs;
  if (!s || !s.selectedId) return null;
  const kind = (p.engine as PlayerEngine).kind;
  if (kind === 'native' || (s.native && kind === 'mpv')) return null;
  const cues = s.native ? (s.nativeCues || []) : s.cues;
  if (!cues || !cues.length) return null;
  const list = cues.slice();
  const offset = (s.offset || 0) + (s.shift || 0);
  const rate = s.rate || 1;
  return (t) => { const c = activeCue(list, t, offset, rate); return c ? c.text : null; };
}

let previewTimer: ReturnType<typeof setInterval> | 0 = 0;
function stopPreview(): void {
  if (previewTimer) { clearInterval(previewTimer); previewTimer = 0; }
}
function preview(range: { start: number; end: number }): void {
  stopPreview();
  if (!S.P || !S.P.engine) return;
  const eng = S.P.engine;
  seekTo(range.start);
  eng.play();
  previewTimer = setInterval(() => {
    if (!S.P || S.P.engine !== eng) { stopPreview(); return; }
    const st = eng.state();
    if (st.time >= range.end - 0.05 || st.ended) { eng.pause(); stopPreview(); }
  }, 100);
}

let opening = false;
export async function openClip(sendToFriend?: () => void): Promise<void> {
  const ui = S.ui as PlayerUI;
  const p = S.P;
  if (opening || !p || !canClip(p)) return;
  opening = true;
  try {
    const { openClipView } = await import('./clipView');
    if (S.P !== p) return;
    const urls = clipUrlsOf(p);
    const eng = p.engine as PlayerEngine;
    const st = eng.state();
    if (!st.paused) eng.pause();
    const subAt = subtitleSnapshot(p);
    const series = p.req && p.req.type === 'tv';
    openClipView({
      root: ui.root,
      title: (p.req && p.req.name) || (p.meta && p.meta.title) || 'Laststream',
      season: series && p.cur ? p.cur.season : null,
      episode: series && p.cur ? p.cur.episode : null,
      pos: st.time,
      duration: st.duration,
      hasSubs: !!subAt,
      subtitleAt: subAt || (() => null),
      audioLang: p.audioLang || '',
      fetchRange: fetchRangeOf(urls),
      loadAc3: loadAc3Decoder,
      preview,
      stopPreview,
      now: () => (S.P === p && p.engine ? p.engine.state().time : -1),
      toast: (msg) => ui.toast(msg, 3500),
      sendToFriend,
    });
    unlockFeature('clip');
  } catch {
    ui.toast(tr('Impossible d’ouvrir la création de clip.'), 3000);
  } finally {
    opening = false;
  }
}

export function clipOpen(): boolean {
  return !!(S.ui && S.ui.root && S.ui.root.querySelector('.lp-clip'));
}
export function closeClip(): void {
  stopPreview();
  const el = S.ui && S.ui.root ? S.ui.root.querySelector('.lp-clip') : null;
  if (el) import('./clipView').then((m) => m.closeClipView()).catch(() => el.remove());
}
