import { holeClipFor, MINI_RADIUS, type Rect } from './mini';

const IGNORED_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT']);
const IGNORED_IDS = new Set(['toast']);

const intersects = (a: Rect, b: Rect): boolean => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
const isTransparent = (c: string): boolean => !c || c === 'transparent' || /^rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)$/.test(c);

interface SavedStyle { clip: string; bg: string; minHeight: string }
type Watcher = Pick<MutationObserver, 'disconnect'> & Partial<Pick<MutationObserver, 'observe'>>;

export class PageHole {
  keep: Element[];
  saved = new Map<HTMLElement, SavedStyle>();
  rect: Rect | null = null;
  raf = 0;
  timer: ReturnType<typeof setTimeout> | 0 = 0;
  obs: Watcher | null = null;
  onEvent: () => void;

  constructor(keep: Element[] = []) {
    this.keep = keep;
    this.onEvent = () => this.schedule();
  }

  apply(rect: Rect | null): void {
    this.rect = rect;
    if (!rect) { this.release(); return; }
    this.watch();
    this.paint();
  }

  paint(): void {
    const rect = this.rect;
    if (!rect) return;
    this.observeChildren();
    for (const el of Array.from(document.body.children)) {
      if (!(el instanceof HTMLElement) || IGNORED_TAGS.has(el.tagName) || IGNORED_IDS.has(el.id) || this.keep.includes(el)) continue;
      const box = el.getBoundingClientRect();
      if (el.hidden || (box.width === 0 && box.height === 0)) { this.restore(el); continue; }
      const mine = { left: box.left, top: box.top, width: box.width, height: box.height };
      if (!intersects(mine, rect)) { this.restore(el); continue; }
      if (!this.saved.has(el)) {
        this.saved.set(el, { clip: el.style.clipPath, bg: el.style.background, minHeight: el.style.minHeight });
        const cs = getComputedStyle(el);
        if (cs.position !== 'fixed' && isTransparent(cs.backgroundColor)) {
          el.style.background = 'var(--bg)';
          if (el.id === 'app') el.style.minHeight = '100vh';
        }
      }
      el.style.clipPath = holeClipFor(mine, rect, MINI_RADIUS);
    }
  }

  restore(el: HTMLElement): void {
    const s = this.saved.get(el);
    if (!s) return;
    el.style.clipPath = s.clip;
    el.style.background = s.bg;
    el.style.minHeight = s.minHeight;
    this.saved.delete(el);
  }

  release(): void {
    this.unwatch();
    for (const el of Array.from(this.saved.keys())) this.restore(el);
    this.rect = null;
  }

  schedule(): void {
    if (this.raf || this.timer || !this.rect) return;
    const run = () => { this.raf = 0; this.timer = 0; this.paint(); };
    if (typeof requestAnimationFrame === 'function') this.raf = requestAnimationFrame(run);
    else this.timer = setTimeout(run, 0);
  }

  watch(): void {
    if (this.obs) return;
    window.addEventListener('scroll', this.onEvent, true);
    window.addEventListener('resize', this.onEvent);
    window.addEventListener('hashchange', this.onEvent);
    window.addEventListener('popstate', this.onEvent);
    if (typeof MutationObserver === 'function') {
      const mo = new MutationObserver(this.onEvent);
      this.obs = mo;
      mo.observe(document.body, { childList: true });
      this.observeChildren();
    } else this.obs = { disconnect() {} };
  }

  observeChildren(): void {
    if (!this.obs || !this.obs.observe) return;
    for (const el of Array.from(document.body.children)) if (el instanceof HTMLElement) this.obs.observe(el, { attributes: true, attributeFilter: ['hidden'] });
  }

  unwatch(): void {
    if (!this.obs) return;
    window.removeEventListener('scroll', this.onEvent, true);
    window.removeEventListener('resize', this.onEvent);
    window.removeEventListener('hashchange', this.onEvent);
    window.removeEventListener('popstate', this.onEvent);
    this.obs.disconnect();
    this.obs = null;
    if (this.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.raf);
    clearTimeout(this.timer);
    this.raf = 0;
    this.timer = 0;
  }
}
