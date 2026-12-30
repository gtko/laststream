export type LogoTone = 'dark' | 'dim' | null;

const DARK_MAX = 0.22;
const DIM_MAX = 0.38;

export function opaqueLuminance(data: ArrayLike<number>): number | null {
  let sum = 0;
  let weight = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    const a = data[i + 3]! / 255;
    if (a < 0.5) continue;
    const lum = (0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!) / 255;
    sum += lum * a;
    weight += a;
  }
  return weight ? sum / weight : null;
}

export function toneOf(lum: number | null): LogoTone {
  if (lum === null) return null;
  if (lum < DARK_MAX) return 'dark';
  if (lum < DIM_MAX) return 'dim';
  return null;
}

export const probeUrl = (src: string) => src.replace(/(image\.tmdb\.org\/t\/p\/)(w\d+|original)\//, '$1w185/');

const SELECTOR = 'img.logo-img, .lp-load-logo img, img.cf-logo, img.ct-logo';
const cache = new Map<string, Promise<LogoTone>>();

function measure(src: string): Promise<LogoTone> {
  let p = cache.get(src);
  if (p) return p;
  p = new Promise<LogoTone>((resolve) => {
    const probe = new Image();
    probe.crossOrigin = 'anonymous';
    probe.decoding = 'async';
    probe.onload = () => {
      try {
        const w = Math.min(96, probe.naturalWidth || 96);
        const h = Math.max(1, Math.round(w * ((probe.naturalHeight || 1) / (probe.naturalWidth || 1))));
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.drawImage(probe, 0, 0, w, h);
        resolve(toneOf(opaqueLuminance(ctx.getImageData(0, 0, w, h).data)));
      } catch { resolve(null); }
    };
    probe.onerror = () => resolve(null);
    probe.src = probeUrl(src);
  });
  cache.set(src, p);
  return p;
}

function apply(img: HTMLImageElement) {
  if (document.documentElement.dataset.tvLite) return;
  const src = img.currentSrc || img.src;
  if (!src || src.startsWith('data:') || img.dataset.tone === src) return;
  img.dataset.tone = src;
  void measure(src).then((tone) => {
    if ((img.currentSrc || img.src) !== src) return;
    img.classList.toggle('logo-dark', tone === 'dark');
    img.classList.toggle('logo-dim', tone === 'dim');
  });
}

export function initLogoContrast() {
  document.addEventListener('load', (e) => {
    const el = e.target;
    if (el instanceof HTMLImageElement && el.matches(SELECTOR)) apply(el);
  }, true);
}
