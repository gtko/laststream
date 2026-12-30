import './heroPair.css';
import { fillBars } from './trailerBars';

export const PAIR_SCALE = 0.5;

const px = (n: number): string => Math.round(n * 100) / 100 + 'px';

function within(el: HTMLElement, box: HTMLElement) {
  let x = 0, y = 0;
  for (let n: HTMLElement | null = el; n && n !== box; n = n.offsetParent as HTMLElement | null) { x += n.offsetLeft; y += n.offsetTop; }
  return { x, y };
}

export function heroPair(slide: Element): () => void {
  const box = slide.querySelector<HTMLElement>('.hero-content');
  if (!box) return () => {};
  const anchor = () => box.querySelector<HTMLElement>('.hero-actions > .btn-primary');
  const apply = () => {
    const title = box.querySelector<HTMLElement>('.hero-title');
    const btn = anchor();
    if (!title || !btn) return;
    const a = within(btn, box);
    const dx = getComputedStyle(box).direction === 'rtl' ? -a.x : box.offsetWidth - a.x - btn.offsetWidth;
    const dy = within(title, box).y + title.offsetHeight * (1 - PAIR_SCALE / 2) - a.y - btn.offsetHeight / 2;
    btn.style.setProperty('--f-bx', px(dx));
    btn.style.setProperty('--f-by', px(dy));
  };
  const ro = new ResizeObserver(apply);
  const watch = () => {
    ro.disconnect();
    [box, box.querySelector('.hero-title'), anchor()].forEach((el) => { if (el) ro.observe(el); });
    apply();
  };
  const mo = new MutationObserver(watch);
  mo.observe(box, { childList: true });
  watch();
  return () => {
    mo.disconnect();
    ro.disconnect();
    const btn = anchor();
    btn?.style.removeProperty('--f-bx');
    btn?.style.removeProperty('--f-by');
  };
}

export function heroStage(slide: Element, iframe: HTMLIFrameElement, key: string, refit: () => void): () => void {
  const unpair = heroPair(slide);
  const unfill = fillBars(iframe, key, refit);
  return () => { unpair(); unfill(); };
}
