import { isAndroidApp } from '../data/config';

const TV_FORCE_KEY = 'laststream.ui.tv';
const TV_UA = /Android TV|GoogleTV|AFT|BRAVIA|SMART-TV/i;
const WEBOS_UA = /Web0S|webOS/;

function forced(): string | null {
  try { return localStorage.getItem(TV_FORCE_KEY); } catch (_) { return null; }
}

export function setTvMode(on: boolean, reload = true): void {
  try { localStorage.setItem(TV_FORCE_KEY, on ? '1' : '0'); } catch (_) {}
  if (reload) location.reload();
}

export function isWebOs() {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  if (WEBOS_UA.test(ua)) return true;
  try { return typeof window !== 'undefined' && !!(window as Window & { PalmSystem?: unknown }).PalmSystem; } catch (_) { return false; }
}

export function isTvDevice() {
  const f = forced();
  if (f === '1') return true;
  if (f === '0') return false;
  if (isWebOs()) return true;
  if (!isAndroidApp()) return false;
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  if (TV_UA.test(ua)) return true;
  try { return !!(typeof matchMedia === 'function' && matchMedia('(pointer: none)').matches); } catch (_) { return false; }
}

function tvFromUrl(): void {
  const m = /[?&]tv=([01])(?:&|$)/.exec(location.search);
  if (m) setTvMode(m[1] === '1', false);
}

tvFromUrl();

function onToggleKey(e: KeyboardEvent): void {
  if (!e.ctrlKey || !e.altKey || e.metaKey || e.shiftKey || e.code !== 'KeyT') return;
  e.preventDefault();
  setTvMode(!isTvDevice());
}

const TV_WIDTH_KEY = 'laststream.ui.tvWidth';
const PEEK_VIDEO_KEY = 'laststream.ui.peekVideo';
export const TV_WIDTHS = ['1280', '1600', '1920'] as const;
export type TvWidth = typeof TV_WIDTHS[number];
const TV_WIDTH_DEFAULT: TvWidth = '1600';

export function isAndroidTvApp(): boolean {
  return isTvDevice() && isAndroidApp() && !isWebOs();
}

export function peekVideoOn(): boolean {
  try {
    if (localStorage.getItem('laststream.ambient') === '0') return false;
    const v = localStorage.getItem(PEEK_VIDEO_KEY);
    if (v === '1') return true;
    if (v === '0') return false;
  } catch (_) {}
  if (typeof document !== 'undefined' && document.documentElement.dataset.tvLite) return false;
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !(c && (c.saveData || /2g/.test(c.effectiveType || '')));
}

export function setPeekVideoOn(on: boolean): void {
  try { localStorage.setItem(PEEK_VIDEO_KEY, on ? '1' : '0'); } catch (_) {}
}

export function tvUiWidth(): TvWidth {
  try {
    const v = localStorage.getItem(TV_WIDTH_KEY);
    if (v && (TV_WIDTHS as readonly string[]).includes(v)) return v as TvWidth;
  } catch (_) {}
  return TV_WIDTH_DEFAULT;
}

export function setTvUiWidth(w: TvWidth): void {
  try { localStorage.setItem(TV_WIDTH_KEY, w); } catch (_) {}
  applyTvViewport();
}

function applyTvViewport(): void {
  const meta = document.querySelector('meta[name="viewport"]');
  if (meta) meta.setAttribute('content', 'width=' + tvUiWidth() + ', user-scalable=no');
}

export function applyDeviceMode() {
  document.addEventListener('keydown', onToggleKey);
  const root = document.documentElement;
  if (isTvDevice()) root.dataset.device = 'tv'; else delete root.dataset.device;
  if (isAndroidTvApp()) {
    root.dataset.tvLite = '1';
    applyTvViewport();
  } else delete root.dataset.tvLite;
}

if (isAndroidTvApp()) applyTvViewport();
