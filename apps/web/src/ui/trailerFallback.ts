import { YT_ORIGIN } from './constants';
import { isTrailerFailed, isUnplayableError, markTrailerFailed, parseYoutubeError } from '../data/trailerHealth';

const REVEAL_MS = 3000;

interface TrailerCandidate { key: string; vo: boolean }
interface TrailerHolder { trailers?: unknown; trailer?: string; trailerVO?: boolean }
interface AmbientOpts { srcFor: (key: string) => string; onReveal?: () => void; onSwap?: (next: TrailerCandidate) => void; onReload?: (iframe: HTMLIFrameElement) => void; onExhausted?: () => void; revealMs?: number }

export function nextTrailer(d: TrailerHolder | null | undefined, failedKey: string): TrailerCandidate | null {
  markTrailerFailed(failedKey);
  if (!d) return null;
  const rest = (Array.isArray(d.trailers) ? (d.trailers as TrailerCandidate[]) : []).filter((t) => t.key !== failedKey && !isTrailerFailed(t.key));
  d.trailers = rest;
  const next = rest[0] || null;
  d.trailer = next ? next.key : '';
  d.trailerVO = next ? next.vo : false;
  return next;
}

export function guardEmbed(iframe: HTMLIFrameElement, o: { onFail?: (code: number | null) => void; onPlaying?: () => void; revealMs?: number } = {}): () => void {
  const { onFail, onPlaying, revealMs = REVEAL_MS } = o;
  let off = false;
  let revealed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    if (off) return;
    off = true;
    clearTimeout(timer);
    window.removeEventListener('message', onMsg);
  };
  const reveal = () => {
    if (off || revealed) return;
    revealed = true;
    clearTimeout(timer);
    if (onPlaying) onPlaying();
  };
  function onMsg(e: MessageEvent) {
    if (off || !iframe || !iframe.contentWindow || e.origin !== YT_ORIGIN || e.source !== iframe.contentWindow) return;
    const code = parseYoutubeError(e.data);
    if (isUnplayableError(code)) {
      cancel();
      if (onFail) onFail(code);
      return;
    }
    if (revealed || typeof e.data !== 'string') return;
    let d;
    try { d = JSON.parse(e.data); } catch (_) { return; }
    const st = d && d.info && d.info.playerState;
    if (st === 1 || st === 3) reveal();
  }
  window.addEventListener('message', onMsg);
  timer = setTimeout(reveal, revealMs);
  try { (iframe.contentWindow as Window).postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), YT_ORIGIN); } catch (_) {}
  return cancel;
}

export function guardAmbient(iframe: HTMLIFrameElement, d: TrailerHolder | null | undefined, key: string, o: AmbientOpts): () => void {
  const { srcFor, onReveal, onSwap, onReload, onExhausted, revealMs } = o;
  let cur = key;
  let cancel = () => {};
  let dead = false;
  let swapped = false;
  const arm = () => {
    if (dead) return;
    cancel();
    if (swapped && onReload) onReload(iframe);
    cancel = guardEmbed(iframe, {
      revealMs,
      onPlaying: () => { if (!dead && onReveal) onReveal(); },
      onFail: () => {
        if (dead) return;
        const next = nextTrailer(d, cur);
        if (!next) {
          dead = true;
          iframe.removeEventListener('load', arm);
          if (onExhausted) onExhausted();
          return;
        }
        cur = next.key;
        swapped = true;
        if (onSwap) onSwap(next);
        iframe.src = srcFor(next.key);
      },
    });
  };
  iframe.addEventListener('load', arm);
  return () => {
    dead = true;
    cancel();
    iframe.removeEventListener('load', arm);
  };
}

export function hideTrailerButtons(root: ParentNode | null | undefined, keys?: string[]): void {
  if (!root) return;
  if (keys) {
    root.querySelectorAll<HTMLElement>('[data-vid]').forEach((b) => { if (keys.includes(b.dataset.vid as string)) b.remove(); });
    return;
  }
  root.querySelectorAll('[data-trailer], [data-vid]').forEach((b) => b.remove());
}
