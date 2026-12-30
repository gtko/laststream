const FRAMES = ['hq1', 'hq2', 'hq3'];
const FRAME_W = 480;
const FRAME_H = 360;
const VIDEO_H = 270;
const DARK = 24;
const MIN_BAR = 0.02;
const MAX_ZOOM = 1.4;
const EDGE = 1.02;

const rowIsDark = (px: Uint8ClampedArray, y: number): boolean => {
  for (let i = y * FRAME_W * 4, end = i + FRAME_W * 4; i < end; i += 4) {
    if (Math.max(px[i]!, px[i + 1]!, px[i + 2]!) > DARK) return false;
  }
  return true;
};

export function barShare(px: Uint8ClampedArray): number | null {
  const first = (FRAME_H - VIDEO_H) / 2;
  const last = first + VIDEO_H - 1;
  let top = 0;
  while (top < VIDEO_H && rowIsDark(px, first + top)) top++;
  if (top === VIDEO_H) return null;
  let bottom = 0;
  while (rowIsDark(px, last - bottom)) bottom++;
  return Math.min(top, bottom) / VIDEO_H;
}

export function zoomFor(shares: Array<number | null>): number {
  const seen = shares.filter((s): s is number => s !== null);
  const bar = seen.length ? Math.min(...seen) : 0;
  return bar < MIN_BAR ? 1 : Math.min(MAX_ZOOM, EDGE / (1 - 2 * bar));
}

function readFrame(key: string, name: string): Promise<number | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onerror = () => resolve(null);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = FRAME_W;
      canvas.height = FRAME_H;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx || img.naturalWidth !== FRAME_W || img.naturalHeight !== FRAME_H) { resolve(null); return; }
      ctx.drawImage(img, 0, 0);
      try { resolve(barShare(ctx.getImageData(0, 0, FRAME_W, FRAME_H).data)); } catch { resolve(null); }
    };
    img.src = 'https://i.ytimg.com/vi/' + encodeURIComponent(key) + '/' + name + '.jpg';
  });
}

const known = new Map<string, Promise<number>>();

export function trailerZoom(key: string): Promise<number> {
  let zoom = known.get(key);
  if (!zoom) {
    zoom = Promise.all(FRAMES.map((name) => readFrame(key, name))).then(zoomFor);
    known.set(key, zoom);
  }
  return zoom;
}

const keyOf = (src: string): string => /\/embed\/([^?]+)/.exec(src)?.[1] ?? '';

export function fillBars(iframe: HTMLIFrameElement, key: string, refit: () => void): () => void {
  let cur = '';
  let done = false;
  const show = (next: string) => {
    if (!next || next === cur) return;
    cur = next;
    trailerZoom(next).then((zoom) => {
      if (done || cur !== next) return;
      iframe.dataset.fill = String(zoom);
      refit();
    });
  };
  const src = iframe.src;
  const onLoad = () => { if (iframe.src !== src) show(decodeURIComponent(keyOf(iframe.src))); };
  iframe.addEventListener('load', onLoad);
  show(key);
  return () => {
    done = true;
    iframe.removeEventListener('load', onLoad);
    delete iframe.dataset.fill;
  };
}
