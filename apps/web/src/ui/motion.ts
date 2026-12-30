import '../styles/motion.css';
import { motionHooks } from './motionHooks';
import { initFicheZoom } from './ficheZoom';
import { initViewMorph } from './viewMorph';
import './prefetch';
import './tint';

const root = document.documentElement;
const reduceMq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
const hasIndividualTransforms = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('scale', '1');

export function motionOn() {
  return !(reduceMq && reduceMq.matches) && root.dataset.device !== 'tv' && !root.dataset.lite && hasIndividualTransforms && typeof Element.prototype.animate === 'function';
}

export const EASE_OUT = 'cubic-bezier(0.05, 0.7, 0.1, 1)';
const EASE_STD = 'cubic-bezier(0.2, 0, 0, 1)';
const EASE_SPRING = 'cubic-bezier(0.34, 1.56, 0.64, 1)';

const PRESSABLE = 'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], summary, label.set-switch, .card';
const NO_PRESS = '[data-no-press], input, textarea, select, [contenteditable="true"], .lp-seek, .lp-vol, [role="slider"]';
const NO_RIPPLE = '[data-no-ripple]';

function pressTarget(t: EventTarget | null) {
  if (!(t instanceof Element)) return null;
  const el = t.closest(PRESSABLE);
  if (!el || el.closest(NO_PRESS) || (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') return null;
  return el as HTMLElement;
}

function pressScale(r: DOMRect) {
  const s = 1 - 6 / Math.max(r.width, r.height, 1);
  return Math.min(0.985, Math.max(0.92, s));
}

function rippleHost(el: HTMLElement) {
  if (el.classList.contains('card')) return el.querySelector<HTMLElement>('.card-media');
  return el;
}

function canHostRipple(host: HTMLElement) {
  const cs = getComputedStyle(host);
  if (cs.display === 'inline' || cs.display === 'contents' || cs.display === 'none') return false;
  if (cs.position !== 'static') return true;
  for (const c of host.children) {
    const p = getComputedStyle(c).position;
    if (p === 'absolute' || p === 'fixed') return false;
  }
  host.style.position = 'relative';
  return true;
}

function ripple(host: HTMLElement, x: number, y: number) {
  const r = host.getBoundingClientRect();
  if (r.width < 8 || r.height < 8 || r.width * r.height > 900 * 700) return () => {};
  if (!canHostRipple(host)) return () => {};
  let layer = host.querySelector<HTMLElement>(':scope > .m-ripples');
  if (!layer) {
    layer = document.createElement('span');
    layer.className = 'm-ripples';
    layer.setAttribute('aria-hidden', 'true');
    host.append(layer);
  }
  const cx = x - r.left;
  const cy = y - r.top;
  const radius = Math.hypot(Math.max(cx, r.width - cx), Math.max(cy, r.height - cy));
  const dot = document.createElement('span');
  dot.className = 'm-ripple';
  dot.style.width = dot.style.height = radius * 2 + 'px';
  dot.style.left = cx - radius + 'px';
  dot.style.top = cy - radius + 'px';
  layer.append(dot);
  const born = performance.now();
  const grow = Math.min(600, 320 + radius * 0.9);
  dot.animate([{ transform: 'scale(0.12)', opacity: 0 }, { opacity: 1, offset: 0.12 }, { transform: 'scale(1)', opacity: 1 }], { duration: grow, easing: EASE_STD, fill: 'forwards' });
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const wait = Math.max(0, grow * 0.4 - (performance.now() - born));
    setTimeout(() => {
      const fade = dot.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 320, easing: 'linear', fill: 'forwards' });
      fade.onfinish = () => { dot.remove(); if (layer && !layer.childElementCount) layer.remove(); };
    }, wait);
  };
}

interface Press { el: HTMLElement; id: number; scale: Animation | null; release: () => void; timer: number; x: number; y: number; rippled: boolean }
let press: Press | null = null;

function pressIn(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  const s = pressScale(r);
  return el.animate([{ scale: '1' }, { scale: String(s) }], { duration: 110, easing: EASE_STD, fill: 'forwards' });
}

function pressOut(p: Press) {
  if (p.timer) clearTimeout(p.timer);
  if (p.scale) {
    const anim = p.scale;
    const back = p.el.animate([{ scale: String(getComputedStyle(p.el).scale === 'none' ? 1 : getComputedStyle(p.el).scale) }, { scale: '1' }], { duration: 280, easing: EASE_SPRING });
    anim.cancel();
    back.onfinish = () => back.cancel();
  }
  p.release();
}

function startRipple(p: Press) {
  if (p.rippled) return;
  p.rippled = true;
  const host = p.el.closest(NO_RIPPLE) ? null : rippleHost(p.el);
  if (host) p.release = ripple(host, p.x, p.y);
}

document.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !e.isPrimary || !motionOn()) return;
  const el = pressTarget(e.target);
  if (!el) return;
  if (press) pressOut(press);
  const p: Press = { el, id: e.pointerId, scale: null, release: () => {}, timer: 0, x: e.clientX, y: e.clientY, rippled: false };
  press = p;
  if (e.pointerType === 'mouse' || e.pointerType === 'pen') {
    p.scale = pressIn(el);
    startRipple(p);
  } else {
    p.timer = window.setTimeout(() => { p.timer = 0; if (press === p) { p.scale = pressIn(el); startRipple(p); } }, 70);
  }
}, { capture: true, passive: true });

function endPress(e: PointerEvent, tapped: boolean) {
  const p = press;
  if (!p || e.pointerId !== p.id) return;
  press = null;
  if (tapped && !p.rippled) { if (p.timer) clearTimeout(p.timer); p.timer = 0; p.scale = pressIn(p.el); startRipple(p); }
  pressOut(p);
}
document.addEventListener('pointerup', (e) => endPress(e, true), { capture: true, passive: true });
document.addEventListener('pointercancel', (e) => endPress(e, false), { capture: true, passive: true });
document.addEventListener('pointermove', (e) => {
  const p = press;
  if (!p || e.pointerId !== p.id) return;
  if (Math.abs(e.clientX - p.x) > 12 || Math.abs(e.clientY - p.y) > 12) {
    if (e.pointerType !== 'mouse') { press = null; pressOut(p); }
  }
}, { capture: true, passive: true });

document.addEventListener('keydown', (e) => {
  if ((e.key !== 'Enter' && e.key !== ' ') || e.repeat || !motionOn()) return;
  const el = pressTarget(e.target);
  if (!el || el.closest(NO_RIPPLE)) return;
  const host = rippleHost(el);
  if (!host) return;
  const r = host.getBoundingClientRect();
  const release = ripple(host, r.left + r.width / 2, r.top + r.height / 2);
  setTimeout(release, 120);
}, true);

const REVEAL = [
  '.row-section',
  '.f-sec', '.svc-head', '.hub-title', '.lib-grid > *', '.dl-card', '.set-sec', '.set-card', '.stats-card',
  '.fo-topic', '.fo-cat', '.fo-card', '.ens-card', '.pp-head', '.search-results > *',
].join(', ');
const FADE_IMG = '.card-media > img, .f-bg > img, .pp-photo img, .cast img, .ep img, .up-card img, .sv-tile-media > img';

let quietUntil = 0;
let io: IntersectionObserver | null = null;
let batch = 0;
let batchReset = 0;

function revealNow(el: HTMLElement, delay: number) {
  el.style.setProperty('--m-delay', delay + 'ms');
  el.classList.add('m-in');
  el.addEventListener('animationend', function done(ev: AnimationEvent) {
    if (ev.target !== el) return;
    el.removeEventListener('animationend', done);
    el.classList.remove('m-pre', 'm-in');
    el.style.removeProperty('--m-delay');
  });
  setTimeout(() => { el.classList.remove('m-pre', 'm-in'); }, 1400 + delay);
}

function observer() {
  if (io) return io;
  io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      const el = en.target as HTMLElement;
      io?.unobserve(el);
      if (!el.classList.contains('m-pre')) continue;
      revealNow(el, Math.min(batch, 6) * 45);
      batch++;
    }
    clearTimeout(batchReset);
    batchReset = window.setTimeout(() => { batch = 0; }, 120);
  }, { threshold: 0 });
  return io;
}

function track(el: HTMLElement) {
  if (el.classList.contains('m-pre') || el.dataset.mSeen) return;
  el.dataset.mSeen = '1';
  if (performance.now() < quietUntil) return;
  el.classList.add('m-pre');
  observer().observe(el);
}

function trackImg(img: HTMLImageElement) {
  if (img.dataset.mImg) return;
  img.dataset.mImg = '1';
  if (img.complete && img.naturalWidth > 0) return;
  img.classList.add('m-img');
  const done = () => { img.classList.add('m-loaded'); img.removeEventListener('load', done); img.removeEventListener('error', fail); };
  const fail = () => { img.classList.remove('m-img'); img.removeEventListener('load', done); img.removeEventListener('error', fail); };
  img.addEventListener('load', done);
  img.addEventListener('error', fail);
}

const SCAN = REVEAL + ', ' + FADE_IMG;
function scan(node: Node) {
  if (!(node instanceof HTMLElement)) return;
  visit(node);
  if (node.firstElementChild) node.querySelectorAll<HTMLElement>(SCAN).forEach(visit);
}
function visit(el: HTMLElement) {
  if (el.tagName === 'IMG') { if (el.matches(FADE_IMG)) trackImg(el as HTMLImageElement); }
  else if (el.matches(REVEAL)) track(el);
}

let mo: MutationObserver | null = null;
function startObserving() {
  if (mo || typeof MutationObserver !== 'function' || typeof IntersectionObserver !== 'function') return;
  mo = new MutationObserver((records) => {
    if (!motionOn()) return;
    for (const rec of records) for (const n of rec.addedNodes) scan(n);
  });
  mo.observe(document.body, { childList: true, subtree: true });
}
if (document.body) startObserving(); else document.addEventListener('DOMContentLoaded', startObserving, { once: true });

function settle(scope: HTMLElement) {
  scope.querySelectorAll('.m-pre').forEach((el) => {
    io?.unobserve(el);
    el.classList.remove('m-pre', 'm-in');
  });
}

function contentOf(el: HTMLElement): Element[] {
  const bar = el.querySelector('.topbar');
  if (!bar) return [el];
  const out: Element[] = [];
  for (let n: Element = bar; n !== el && n.parentElement; n = n.parentElement) out.push(...Array.from(n.parentElement.children).filter((c) => c !== n));
  return out;
}

export function enterView(el: HTMLElement | null | undefined) {
  if (!motionOn() || !el || root.classList.contains('is-morphing')) return;
  for (const part of contentOf(el)) part.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: EASE_STD });
}

export function returnView(el: HTMLElement | null | undefined) {
  if (!el) return;
  quietUntil = performance.now() + 600;
  settle(el);
  if (motionOn() && !root.classList.contains('is-morphing')) contentOf(el).forEach((part) => part.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 200, easing: EASE_STD }));
}

let bar: HTMLElement | null = null;
let pending = 0;
let showTimer = 0;
let grow: Animation | null = null;

function barEl() {
  if (bar) return bar;
  bar = document.createElement('div');
  bar.className = 'm-progress';
  bar.setAttribute('aria-hidden', 'true');
  document.body.append(bar);
  return bar;
}

export function navProgress() {
  if (!motionOn()) return () => {};
  pending++;
  if (pending === 1) {
    clearTimeout(showTimer);
    showTimer = window.setTimeout(() => {
      const b = barEl();
      b.classList.add('is-on');
      if (grow) grow.cancel();
      grow = b.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(0.35)', offset: 0.2 }, { transform: 'scaleX(0.85)' }], { duration: 6000, easing: 'cubic-bezier(0.1, 0.6, 0.2, 1)', fill: 'forwards' });
    }, 120);
  }
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    pending = Math.max(0, pending - 1);
    if (pending) return;
    clearTimeout(showTimer);
    if (!bar || !bar.classList.contains('is-on')) return;
    const b = bar;
    const from = getComputedStyle(b).transform;
    if (grow) { grow.cancel(); grow = null; }
    const fin = b.animate([{ transform: from === 'none' ? 'scaleX(0.85)' : from }, { transform: 'scaleX(1)' }], { duration: 180, easing: EASE_STD, fill: 'forwards' });
    fin.onfinish = () => {
      const out = b.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'forwards' });
      out.onfinish = () => { if (!pending) b.classList.remove('is-on'); fin.cancel(); out.cancel(); };
    };
  };
}

motionHooks.enterView = enterView;
motionHooks.returnView = returnView;
motionHooks.navProgress = navProgress;
initFicheZoom(motionOn);
initViewMorph(motionOn);
