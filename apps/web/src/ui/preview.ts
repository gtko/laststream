import { silenceYoutubeIframes } from './ytSilence';
import { getDetail } from './catalog';
import { DWELL_MS, FICHE_IDLE_MS, REDUCE, STILL, YT_ORIGIN, ambientOn, isTvLite } from './constants';
import { peekVideoOn } from './device';
import { ICON } from './icons';
import { app, detailEl } from './dom';
import { textFade } from './playback';
import { quietGlide, HERO_QUIET } from './ficheQuiet';
import { guardAmbient, hideTrailerButtons } from './trailerFallback';
import { fullTrailerAllowed, trailersAllowed } from '../player/playerState';
import { state } from './state';
import { t } from '../i18n';

export type MediaEl = HTMLElement & { _visible?: boolean };
export interface Preview {
  media: MediaEl;
  wrap: HTMLElement;
  btn: HTMLElement;
  iframe: HTMLIFrameElement;
  muted: boolean;
  vo: boolean;
  ro: ResizeObserver | null;
  unfade: (() => void) | null;
  unglide: (() => void) | null;
  unpair?: () => void;
  unend: (() => void) | null;
  unguard: (() => void) | null;
}
type YtMsg = { event?: string; info?: { playerState?: number } };

let dwellIO: IntersectionObserver | null = null;
export function postYT(iframe: HTMLIFrameElement | null | undefined, func: string, args?: unknown[]) {
  if (iframe && iframe.contentWindow) {
    iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: func, args: args || [] }), YT_ORIGIN);
  }
}

export function whenPlaying(iframe: HTMLIFrameElement, cb: () => void, delayMs = 2600, fallbackMs = 6000) {
  let done = false;
  let timer: ReturnType<typeof setTimeout> | 0 = 0;
  const fire = () => { if (!done) { done = true; cleanup(); cb(); } };
  const onMsg = (e: MessageEvent) => {
    if (e.origin !== YT_ORIGIN || e.source !== iframe.contentWindow || typeof e.data !== 'string') return;
    let d: YtMsg | null;
    try { d = JSON.parse(e.data); } catch (_) { return; }
    const st = d && d.info && d.info.playerState;
    if (st === 1 && !timer) timer = setTimeout(fire, delayMs);
    else if (st !== undefined && st !== 1 && timer) { clearTimeout(timer); timer = 0; }
  };
  const fallback = setTimeout(fire, fallbackMs);
  const cleanup = () => { window.removeEventListener('message', onMsg); clearTimeout(timer); clearTimeout(fallback); };
  window.addEventListener('message', onMsg);
  try { iframe.contentWindow!.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), YT_ORIGIN); } catch (_) {}
  return () => { done = true; cleanup(); };
}

export function whenEnded(iframe: HTMLIFrameElement, cb: () => void) {
  const onMsg = (e: MessageEvent) => {
    if (e.origin !== YT_ORIGIN || e.source !== iframe.contentWindow || typeof e.data !== 'string') return;
    let d: YtMsg | null;
    try { d = JSON.parse(e.data); } catch (_) { return; }
    if (d && d.info && d.info.playerState === 0) { window.removeEventListener('message', onMsg); cb(); }
  };
  window.addEventListener('message', onMsg);
  try { iframe.contentWindow!.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), YT_ORIGIN); } catch (_) {}
  return () => window.removeEventListener('message', onMsg);
}

export function paintSound(el: Element, muted: boolean) {
  const btn = el as HTMLElement;
  btn.innerHTML = muted ? ICON.mute : ICON.sound; // eslint-disable-line laststream/no-html-sink
  btn.setAttribute('aria-pressed', String(!muted));
  btn.setAttribute('aria-label', muted ? t('Activer le son') : t('Couper le son'));
  btn.dataset.tip = muted ? t('Activer le son') : t('Couper le son');
}

export function ytSrc(key: string, extra: string) {
  return YT_ORIGIN + '/embed/' + encodeURIComponent(key) + '?' + extra;
}
export const ambientSrc = (key: string, loop = true) =>
  ytSrc(key, 'autoplay=1&mute=1&controls=0&loop=' + (loop ? 1 : 0) + '&playlist=' + encodeURIComponent(key) +
    '&modestbranding=1&rel=0&playsinline=1&disablekb=1&iv_load_policy=3&cc_load_policy=0' +
    '&fs=0&enablejsapi=1' +
    (typeof document !== 'undefined' && (document.documentElement.dataset.tvLite || document.documentElement.dataset.device === 'tv') ? '&vq=medium' : '') +
    '&origin=' + encodeURIComponent(location.origin));

let pooledIframe: HTMLIFrameElement | null = null;
let pooledReady = false;
let pooledOnDestroy: (() => void) | null = null;

export const getYoutubePoolIframe = (): HTMLIFrameElement | null => pooledIframe;

export interface AcquireYoutubeOpts {
  src: string;
  title: string;
  start?: number;
  end?: number;
  onLoad?: (iframe: HTMLIFrameElement) => void;
  onDestroy?: () => void;
}

export function acquireYoutubeIframe(host: HTMLElement, videoId: string, opts: AcquireYoutubeOpts): HTMLIFrameElement {
  if (pooledIframe) {
    const prevDestroy = pooledOnDestroy;
    pooledOnDestroy = null;
    prevDestroy?.();
    const iframe = pooledIframe;
    iframe.title = opts.title;
    pooledOnDestroy = opts.onDestroy ?? null;
    const sameHost = iframe.parentElement === host;
    if (!sameHost) {
      const movable = host as HTMLElement & { moveBefore?: (node: Node, ref: Node | null) => void };
      if (typeof movable.moveBefore === 'function' && iframe.isConnected) {
        movable.moveBefore(iframe, null);
      } else {
        host.appendChild(iframe);
        pooledReady = false;
      }
    }
    if (pooledReady) {
      postYT(iframe, 'mute');
      const payload: Record<string, unknown> = { videoId, suggestedQuality: 'medium' };
      if (opts.start != null) payload.startSeconds = opts.start;
      if (opts.end != null) payload.endSeconds = opts.end;
      postYT(iframe, 'loadVideoById', [payload]);
      postYT(iframe, 'setPlaybackQuality', ['medium']);
      postYT(iframe, 'unloadModule', ['captions']);
      queueMicrotask(() => { if (pooledIframe === iframe) opts.onLoad?.(iframe); });
      return iframe;
    }
    iframe.src = opts.src;
    iframe.addEventListener('load', () => {
      if (pooledIframe !== iframe) return;
      pooledReady = true;
      postYT(iframe, 'setPlaybackQuality', ['medium']);
      opts.onLoad?.(iframe);
    }, { once: true });
    return iframe;
  }
  const iframe = document.createElement('iframe');
  iframe.title = opts.title;
  iframe.tabIndex = -1;
  iframe.allow = 'autoplay; encrypted-media';
  iframe.src = opts.src;
  pooledIframe = iframe;
  pooledReady = false;
  pooledOnDestroy = opts.onDestroy ?? null;
  host.appendChild(iframe);
  iframe.addEventListener('load', () => {
    if (pooledIframe !== iframe) return;
    pooledReady = true;
    postYT(iframe, 'setPlaybackQuality', ['medium']);
    opts.onLoad?.(iframe);
  }, { once: true });
  return iframe;
}

export function pauseYoutubePool(): void {
  if (pooledIframe) {
    try { postYT(pooledIframe, 'pauseVideo'); } catch (_) {}
  }
  if (state.preview?.iframe && state.preview.iframe !== pooledIframe) {
    try { postYT(state.preview.iframe, 'pauseVideo'); } catch (_) {}
  }
}

export function destroyYoutubePool(): void {
  const prevDestroy = pooledOnDestroy;
  pooledOnDestroy = null;
  prevDestroy?.();
  if (pooledIframe) {
    try { postYT(pooledIframe, 'stopVideo'); } catch (_) {}
    pooledIframe.remove();
    pooledIframe = null;
  }
  pooledReady = false;
  stopPreview();
}

const DPAD_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
if (typeof window !== 'undefined') {
  window.addEventListener('ls-player-starting', () => { destroyYoutubePool(); stopFichePoolPreview(); silenceYoutubeIframes(document); });
  window.addEventListener('ls-trim-memory', () => { destroyYoutubePool(); });
  window.addEventListener('keydown', (e) => {
    if (document.documentElement.dataset.device === 'tv' && DPAD_KEYS.has(e.key)) pauseYoutubePool();
  }, { capture: true, passive: true });
  window.addEventListener('blur', () => {
    if (document.documentElement.dataset.device === 'tv') pauseYoutubePool();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pauseYoutubePool();
  });
}

function setCinema(iframe: HTMLIFrameElement | null, on: boolean) {
  if (!iframe) return;
  const hero = iframe.closest('.hero');
  if (!hero) return;
  hero.classList.toggle('is-cinema', on);
  if (hero.parentElement) hero.parentElement.classList.toggle('hero-cinema', on);
  if (state.preview && state.preview.iframe === iframe) fitPreview(state.preview);
}

export function setPreviewSound(iframe: HTMLIFrameElement | null, on: boolean, _vo?: boolean) {
  postYT(iframe, on ? 'unMute' : 'mute');
  setCinema(iframe, on);
  postYT(iframe, 'unloadModule', ['captions']);
}

export function noCaptions(iframe: HTMLIFrameElement, once = false) {
  let done = false;
  const listen = () => {
    done = false;
    try { iframe.contentWindow!.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), YT_ORIGIN); } catch (_) {}
  };
  const stop = () => { window.removeEventListener('message', onMsg); iframe.removeEventListener('load', listen); };
  const onMsg = (e: MessageEvent) => {
    if (!iframe.isConnected) { stop(); return; }
    if (e.origin !== YT_ORIGIN || e.source !== iframe.contentWindow || typeof e.data !== 'string') return;
    let d: YtMsg | null;
    try { d = JSON.parse(e.data); } catch (_) { return; }
    if (!(d && (d.event === 'onReady' || (d.info && d.info.playerState === 1)))) return;
    if (once && done) return;
    postYT(iframe, 'unloadModule', ['captions']);
    if (d.event !== 'onReady') done = true;
  };
  window.addEventListener('message', onMsg);
  iframe.addEventListener('load', listen);
  listen();
  return stop;
}

export function fitPreview(p: { media: Element; iframe: HTMLIFrameElement }) {
  const media = p.media as HTMLElement;
  const w0 = media.offsetWidth;
  const h0 = p.iframe.parentElement?.offsetHeight || media.offsetHeight;
  if (!w0 || !h0) return;
  const k = 1.12;
  const fill = Number(p.iframe.dataset.fill) || 0;
  let w = w0 * k;
  let h = (w * 9) / 16;
  if (h < h0 * Math.max(k, fill)) {
    h = h0 * Math.max(k, fill);
    w = (h * 16) / 9;
  }
  const s = p.iframe.style;
  s.width = w + 'px';
  s.height = h + 'px';
  s.left = (w0 - w) / 2 + 'px';
  const center = fill > 1 || media.classList.contains('hero-bg') && !media.closest('.is-cinema');
  s.top = (center ? (h0 - h) / 2 : h0 - h) + 'px';
}

export function stopPreview() {
  const p = state.preview;
  if (!p) return;
  state.preview = null;
  try { postYT(p.iframe, 'pauseVideo'); } catch (_) {}
  setCinema(p.iframe, false);
  if (p.ro) p.ro.disconnect();
  if (p.unfade) p.unfade();
  if (p.unglide) p.unglide();
  p.unpair?.();
  if (p.unend) p.unend();
  if (p.unguard) p.unguard();
  p.wrap.remove();
  p.btn.remove();
}

const previewBlocked = () => state.inDetail || !trailersAllowed() || document.documentElement.classList.contains('tv-peek-on');

function pairHero(p: Preview, key: string) {
  const slide = p.media.closest('.hero-slide');
  if (slide) import('./heroPair').then((m) => { if (state.preview === p) p.unpair = m.heroStage(slide, p.iframe, key, () => fitPreview(p)); }, () => {});
}

export async function startPreview(media: MediaEl) {
  if (REDUCE || STILL || !media.isConnected || !ambientOn() || (isTvLite() && !peekVideoOn()) || previewBlocked()) return;
  const item = state.byKey.get(media.dataset.media);
  if (!item) return;
  const d = await getDetail(item);
  if (!d || !d.trailer || !media.isConnected || media._visible === false || previewBlocked()) return;
  stopPreview();
  const carousel = !!media.closest('[data-hero]');
  const wrap = document.createElement('div');
  wrap.className = 'preview';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'f-round preview-sound';
  btn.setAttribute('data-preview-sound', '');
  if (d.trailerVO) btn.dataset.vo = '1';
  paintSound(btn, true);
  media.appendChild(wrap);
  media.appendChild(btn);
  const p: Preview = { media, wrap, btn, iframe: null as unknown as HTMLIFrameElement, muted: true, vo: !!d.trailerVO, ro: null, unfade: null, unglide: null, unend: null, unguard: null };
  const onLoad = (iframe: HTMLIFrameElement) => {
    if (state.preview !== p) return;
    postYT(iframe, 'mute');
    postYT(iframe, 'playVideo');
    p.unfade = textFade(media.closest<HTMLElement>('.hero-slide'), iframe);
    if (media.closest('.hero-slide')) p.unglide = quietGlide(media.closest('.hero-slide'), HERO_QUIET);
    if (carousel) {
      p.unend = whenEnded(iframe, () => {
        if (state.preview === p) media.dispatchEvent(new CustomEvent('trailerend', { bubbles: true }));
      });
    }
  };
  const iframe = acquireYoutubeIframe(wrap, d.trailer, {
    src: ambientSrc(d.trailer, !carousel),
    title: t('Aperçu vidéo sans son'),
    onLoad,
    onDestroy: () => { if (state.preview === p) stopPreview(); },
  });
  p.iframe = iframe;
  noCaptions(iframe);
  state.preview = p;
  pairHero(p, d.trailer);
  const ro = new ResizeObserver(() => fitPreview(p));
  p.ro = ro;
  ro.observe(media);
  fitPreview(p);
  p.unguard = guardAmbient(iframe, d, d.trailer, {
    srcFor: (k: string) => ambientSrc(k, !carousel),
    onReveal: () => { if (state.preview === p) requestAnimationFrame(() => wrap.classList.add('is-on')); },
    onSwap: (next) => {
      wrap.classList.remove('is-on');
      p.vo = !!next.vo;
      if (next.vo) btn.dataset.vo = '1'; else delete btn.dataset.vo;
    },
    onReload: () => {
      if (state.preview !== p) return;
      postYT(iframe, 'mute');
      postYT(iframe, 'playVideo');
    },
    onExhausted: () => {
      if (state.preview !== p) return;
      stopPreview();
      hideTrailerButtons(media.closest('.hero-slide') || media);
    },
  });
}

interface FichePooled {
  wrap: HTMLDivElement | null;
  ro: ResizeObserver | null;
  io: IntersectionObserver | null;
  unfade: (() => void) | null;
  unguard: (() => void) | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  auto: { start(): void; attach(iframe: HTMLIFrameElement): void; stop(): void } | null;
}
let fichePooled: FichePooled | null = null;

export function stopFichePoolPreview(): void {
  if (!fichePooled) return;
  const cur = fichePooled;
  fichePooled = null;
  clearTimeout(cur.timer);
  cur.io?.disconnect();
  cur.ro?.disconnect();
  cur.unfade?.();
  cur.unguard?.();
  cur.auto?.stop();
  cur.wrap?.remove();
}

export function startFichePoolPreview(m: { trailer?: string; trailerVO?: boolean; trailers?: unknown }, auto: FichePooled['auto'] = null): void {
  stopFichePoolPreview();
  if (!m.trailer || REDUCE || STILL || !ambientOn() || !fullTrailerAllowed()) return;
  const root = detailEl as HTMLElement;
  const bg = root.querySelector('.f-bg');
  const hero = root.querySelector('.f-first');
  if (!bg || !hero) return;
  const me: FichePooled = { wrap: null, ro: null, io: null, unfade: null, unguard: null, timer: undefined, auto };
  fichePooled = me;
  if (auto) auto.start();
  const mount = () => {
    if (fichePooled !== me) return;
    if (document.hidden) { me.timer = setTimeout(mount, 1000); return; }
    const wrap = document.createElement('div');
    wrap.className = 'f-video';
    bg.appendChild(wrap);
    me.wrap = wrap;
    const iframe = acquireYoutubeIframe(wrap, m.trailer as string, {
      src: ambientSrc(m.trailer as string, !auto),
      title: t('Bande-annonce en arrière-plan, sans son'),
      onLoad: (fr) => {
        if (fichePooled !== me) return;
        postYT(fr, 'mute');
        postYT(fr, 'playVideo');
        me.unfade = textFade(root, fr);
        if (auto) auto.attach(fr);
      },
      onDestroy: () => { if (fichePooled === me) stopFichePoolPreview(); },
    });
    noCaptions(iframe);
    const p = { media: bg, iframe };
    me.ro = new ResizeObserver(() => fitPreview(p));
    me.ro.observe(bg);
    fitPreview(p);
    me.unguard = guardAmbient(iframe, m, m.trailer as string, {
      srcFor: (k: string) => ambientSrc(k, !auto),
      onReveal: () => { if (fichePooled === me) requestAnimationFrame(() => wrap.classList.add('is-on')); },
      onSwap: () => { wrap.classList.remove('is-on'); },
      onReload: () => { if (fichePooled === me) { postYT(iframe, 'mute'); postYT(iframe, 'playVideo'); } },
      onExhausted: () => { if (fichePooled === me) { stopFichePoolPreview(); hideTrailerButtons(root, [m.trailer as string]); } },
    });
  };
  me.timer = setTimeout(mount, FICHE_IDLE_MS);
  if ('IntersectionObserver' in window) {
    me.io = new IntersectionObserver((entries) => {
      if (fichePooled !== me || !pooledIframe) return;
      const play = entries[0]!.isIntersecting && !document.hidden && fullTrailerAllowed();
      postYT(pooledIframe, play ? 'playVideo' : 'pauseVideo');
    }, { threshold: 0.2 });
    me.io.observe(hero);
  }
}

export function cancelDwell() {
  clearTimeout(state.dwell.timer ?? undefined);
  state.dwell.timer = null;
  state.dwell.el = null;
}

export function scheduleDwell(el: MediaEl) {
  cancelDwell();
  if (!trailersAllowed()) return;
  state.dwell.el = el;
  state.dwell.timer = setTimeout(() => {
    state.dwell.timer = null;
    state.dwell.el = null;
    if (el._visible !== false) startPreview(el);
  }, DWELL_MS);
}

export function onDwell(entries: IntersectionObserverEntry[]) {
  for (const e of entries) {
    const el = e.target as MediaEl;
    el._visible = e.intersectionRatio >= 0.5;
    if (el._visible) {
      if (state.dwell.el !== el && !(state.preview && state.preview.media === el)) scheduleDwell(el);
    } else {
      if (state.dwell.el === el) cancelDwell();
      if (state.preview && state.preview.media === el) stopPreview();
    }
  }
}

export function setupPreviews() {
  if (dwellIO) dwellIO.disconnect();
  dwellIO = null;
  if (REDUCE || STILL || !('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver(onDwell, { threshold: [0, 0.5] });
  dwellIO = io;
  (app as HTMLElement).querySelectorAll('.hero-slide.is-current [data-media], [data-media]:not(.hero-slide *)').forEach((el) => io.observe(el));
}
