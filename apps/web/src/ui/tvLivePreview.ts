import { tvHlsUrl } from '../data/lt';
import { REDUCE, STILL, ambientOn } from './constants';

export const START_MS = 12000;

interface Source {
  url?: unknown;
  sig?: unknown;
  direct?: unknown;
}

interface HlsLike {
  on(ev: string, cb: (ev: string, data?: { fatal?: boolean }) => void): void;
  loadSource(url: string): void;
  attachMedia(v: HTMLVideoElement): void;
  destroy(): void;
}
interface HlsCtor {
  new (cfg: Record<string, unknown>): HlsLike;
  isSupported(): boolean;
  Events: { ERROR: string; MANIFEST_PARSED: string };
}

interface Preview {
  playId: string;
  video: HTMLVideoElement;
  hls: HlsLike | null;
  timer: number;
  io: IntersectionObserver | null;
}

let cur: Preview | null = null;

let loadHls = (): Promise<HlsCtor> => import('hls.js').then((m) => m.default as unknown as HlsCtor);
export const setHlsLoaderForTests = (fn: () => Promise<HlsCtor>): void => { loadHls = fn; };

const usable = (s: Source | null | undefined): s is Source & { url: string } =>
  !!s && typeof s.url === 'string' && !!s.url && (!!s.sig || (s.direct !== false && /^https:\/\//i.test(s.url)));

export function previewSources(ch: object | null | undefined): string[] {
  const raw = ch as Record<string, unknown> | null | undefined;
  if (!raw || raw.boxOnly) return [];
  const alts = Array.isArray(raw.alternatives) ? (raw.alternatives as Source[]) : [];
  return [{ url: raw.url, sig: raw.sig, direct: raw.direct }, ...alts].filter(usable)
    .map((s) => (typeof s.sig === 'string' && s.sig ? tvHlsUrl({ url: s.url, sig: s.sig }) : s.url)).slice(0, 3);
}

export function stopLivePreview(): void {
  const p = cur;
  if (!p) return;
  cur = null;
  window.clearTimeout(p.timer);
  p.io?.disconnect();
  try { p.hls?.destroy(); } catch {}
  p.video.removeAttribute('src');
  try { p.video.load(); } catch {}
  p.video.remove();
}

function watchVisibility(p: Preview, box: HTMLElement): void {
  if (typeof IntersectionObserver === 'undefined') return;
  p.io?.disconnect();
  p.io = new IntersectionObserver(([e]) => {
    if (!e) return;
    if (e.isIntersecting) void p.video.play()?.catch(() => undefined); else p.video.pause();
  }, { threshold: 0.2 });
  p.io.observe(box);
}

function makeVideo(): HTMLVideoElement {
  const video = document.createElement('video');
  video.className = 'tvh-live';
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.setAttribute('muted', '');
  video.setAttribute('playsinline', '');
  video.setAttribute('aria-hidden', 'true');
  video.tabIndex = -1;
  return video;
}

function run(p: Preview, srcs: string[]): void {
  let idx = 0;
  const alive = (): boolean => cur === p;
  const play = (): void => { void p.video.play()?.catch(() => undefined); };
  const next = (): void => {
    if (!alive()) return;
    window.clearTimeout(p.timer);
    try { p.hls?.destroy(); } catch {}
    p.hls = null;
    const url = srcs[idx++];
    if (url === undefined) { stopLivePreview(); return; }
    p.timer = window.setTimeout(next, START_MS);
    tryOne(url);
  };
  const tryOne = (url: string): void => {
    if (/\.(mp4|webm)(\?|$)/i.test(url)) { p.video.src = url; play(); return; }
    loadHls().then((H) => {
      if (!alive()) return;
      if (!H.isSupported()) {
        if (p.video.canPlayType('application/vnd.apple.mpegurl')) { p.video.src = url; play(); } else next();
        return;
      }
      const h = new H({ maxBufferLength: 8, maxMaxBufferLength: 12, capLevelToPlayerSize: true, startLevel: 0, manifestLoadingMaxRetry: 1, levelLoadingMaxRetry: 2, fragLoadingMaxRetry: 2 });
      p.hls = h;
      h.on(H.Events.ERROR, (_e, d) => { if (d?.fatal) next(); });
      h.on(H.Events.MANIFEST_PARSED, play);
      h.loadSource(url);
      h.attachMedia(p.video);
    }, next);
  };
  p.video.addEventListener('playing', () => {
    if (!alive()) return;
    window.clearTimeout(p.timer);
    p.video.classList.add('is-on');
    p.video.parentElement?.classList.add('is-playing');
  });
  p.video.addEventListener('error', () => { if (!p.hls) next(); });
  next();
}

export function startLivePreview(box: HTMLElement, playId: string, raw: object | null | undefined): void {
  if (cur && cur.playId === playId) {
    box.appendChild(cur.video);
    box.classList.toggle('is-playing', cur.video.classList.contains('is-on'));
    void cur.video.play()?.catch(() => undefined);
    watchVisibility(cur, box);
    return;
  }
  stopLivePreview();
  if (REDUCE || STILL || !ambientOn()) return;
  const srcs = previewSources(raw);
  if (!srcs.length) return;
  const p: Preview = { playId, video: makeVideo(), hls: null, timer: 0, io: null };
  box.appendChild(p.video);
  cur = p;
  run(p, srcs);
  watchVisibility(p, box);
}
