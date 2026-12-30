import { detailEl } from './dom';
import { parseFicheHash } from './ficheRoute';
import { hv } from './hover';
import { motionHooks } from './motionHooks';
import { isHomeHash } from './shellRoute';
import { state } from './state';

export interface Rect { x: number; y: number; w: number; h: number }
interface Art { el: HTMLImageElement; w: number; h: number }
interface Source { img: HTMLImageElement; rect: Rect; radius: number; key: string; at: number; card: boolean }
interface Stage { root: HTMLElement; veil: HTMLElement; box: HTMLElement; scrim: HTMLElement; area: Rect; poster: Art | null; back: Art | null }

const CLICK_MS = 1200;
const OPEN_MS = 440;
const CLOSE_MS = 440;
const COVER_MS = 130;
const REVEAL_MS = 220;
const LAND_MS = 140;
const DECODE_MS = 120;
const FICHE_ART_MS = 350;
const FIND_FRAMES = 15;
const STEPS = 32;
const FOCUS_Y = 0.2;
const MEDIA = '.card-media, .up-media, .hc-media';

const detail = detailEl as HTMLElement;
let motionOn = () => false;
let clicked: Source | null = null;
let origin: { key: string; hash: string; img: HTMLImageElement } | null = null;
let current: Stage | null = null;
let waiting = false;

export const zoomEase = (p: number): number => 1 - (1 - p ** 1.35) ** 3.4;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export const rectAt = (a: Rect, b: Rect, t: number): Rect => ({ x: mix(a.x, b.x, t), y: mix(a.y, b.y, t), w: mix(a.w, b.w, t), h: mix(a.h, b.h, t) });

export function boxTransform(r: Rect, area: Rect): string {
  return `translate(${r.x - area.x}px, ${r.y - area.y}px) scale(${r.w / area.w}, ${r.h / area.h})`;
}

export function artTransform(r: Rect, area: Rect, w: number, h: number): string {
  const sx = r.w / area.w;
  const sy = r.h / area.h;
  const s = Math.max(r.w / w, r.h / h);
  return `translate(${((r.w - s * w) * 0.5) / sx}px, ${((r.h - s * h) * FOCUS_Y) / sy}px) scale(${s / sx}, ${s / sy})`;
}

const loaded = (img: HTMLImageElement) => img.complete && img.naturalWidth > 0;
const wait = (ms: number) => new Promise<void>((res) => { setTimeout(res, ms); });
const frame = () => Promise.race([new Promise<void>((res) => { requestAnimationFrame(() => res()); }), wait(60)]);
const painted = () => frame().then(frame);
const ended = (a: Animation, ms: number) => Promise.race([a.finished.then(() => {}, () => {}), wait(ms + 200)]);

function decoded(img: HTMLImageElement, ms: number) {
  return Promise.race([img.decode().then(() => true, () => false), wait(ms).then(() => false)]);
}

function rectOf(el: Element): Rect {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}

function artOf(el: Element | null | undefined): HTMLImageElement | null {
  const img = el?.querySelector('.card-media > img, .up-media img, .hc-media > img, img');
  return img instanceof HTMLImageElement && loaded(img) ? img : null;
}

const frameOf = (img: HTMLImageElement): Element => img.closest(MEDIA) ?? img;

function mostlyVisible(img: HTMLImageElement): boolean {
  const { x, y, w, h } = rectOf(frameOf(img));
  if (w < 8 || h < 8) return false;
  const vw = Math.min(x + w, innerWidth) - Math.max(x, 0);
  const vh = Math.min(y + h, innerHeight) - Math.max(y, 0);
  return vw > 0 && vh > 0 && vw * vh > w * h * 0.35;
}

function keyOf(el: Element | null): string {
  const d = el instanceof HTMLElement ? el.dataset : {};
  return d.tile || d.open || d.info || '';
}

const radiusOf = (el: Element): number => parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;

function sourceFrom(img: HTMLImageElement | null, key: string, card: boolean): Source | null {
  if (!img || !key) return null;
  const media = frameOf(img);
  return { img, key, card, rect: rectOf(media), radius: radiusOf(media), at: performance.now() };
}

function browserScroll(mode: ScrollRestoration) {
  if ('scrollRestoration' in history) history.scrollRestoration = mode;
}

document.addEventListener('click', (e) => {
  const t = e.target instanceof Element ? e.target : null;
  if (!t) return;
  const card = t.closest('#hovercard');
  if (!card && !e.isTrusted && clicked?.card && performance.now() - clicked.at < 100) return;
  const tile = t.closest('[data-open], [data-info], [data-tile]');
  clicked = card ? sourceFrom(artOf(card), hv.key, true) : sourceFrom(artOf(tile), keyOf(tile), false);
  if (clicked && motionOn()) browserScroll('manual');
}, true);

function layer(cls: string, parent: HTMLElement): HTMLElement {
  const el = document.createElement('div');
  el.className = cls;
  parent.append(el);
  return el;
}

function addArt(stage: Stage, src: string, ratio: number): Art {
  const { area, box, scrim } = stage;
  const el = document.createElement('img');
  el.className = 'fz-art';
  el.alt = '';
  el.src = src;
  const w = Math.max(area.w, area.h * ratio);
  const art = { el, w, h: w / ratio };
  el.style.width = art.w + 'px';
  el.style.height = art.h + 'px';
  el.style.transform = artTransform(area, area, art.w, art.h);
  box.insertBefore(el, scrim);
  return art;
}

function openStage(): Stage {
  const root = document.createElement('div');
  root.className = 'fz';
  root.setAttribute('aria-hidden', 'true');
  const veil = layer('fz-veil', root);
  const probe = layer('f-bg', root);
  document.body.append(root);
  const area = rectOf(probe);
  probe.remove();
  veil.classList.toggle('is-solid', area.h < innerHeight - 1);
  const box = layer('fz-box', root);
  Object.assign(box.style, { left: area.x + 'px', top: area.y + 'px', width: area.w + 'px', height: area.h + 'px' });
  const scrim = layer('f-scrim', box);
  current = { root, veil, box, scrim, area, poster: null, back: null };
  document.documentElement.classList.add('is-morphing');
  return current;
}

function closeStage(stage: Stage) {
  stage.root.remove();
  if (current !== stage) return;
  current = null;
  document.documentElement.classList.remove('is-morphing');
}

function fade(el: HTMLElement, [from, to]: [number, number], duration: number, delay = 0) {
  return el.animate([{ opacity: from }, { opacity: to }], { duration, delay, easing: 'ease-out', fill: 'both' });
}

function zoom(stage: Stage, [from, to]: [Rect, Rect], radius: [number, number], duration: number): Animation {
  const { area, box } = stage;
  const at = Array.from({ length: STEPS + 1 }, (_, i) => zoomEase(i / STEPS));
  const rects = at.map((t) => rectAt(from, to, t));
  const timing: KeyframeAnimationOptions = { duration, easing: 'linear', fill: 'both' };
  for (const art of [stage.poster, stage.back]) {
    art?.el.animate(rects.map((r) => ({ transform: artTransform(r, area, art.w, art.h) })), timing);
  }
  box.animate(rects.map((r, i) => {
    const px = mix(radius[0], radius[1], at[i] as number);
    return { borderRadius: `${(px * area.w) / r.w}px / ${(px * area.h) / r.h}px` };
  }), timing);
  return box.animate(rects.map((r) => ({ transform: boxTransform(r, area) })), timing);
}

const ratioOf = (img: HTMLImageElement) => img.naturalWidth / img.naturalHeight;
const srcOf = (img: HTMLImageElement) => img.currentSrc || img.src;
const ficheArt = () => detail.querySelector<HTMLImageElement>('.fiche .f-bg > img');

function change(stage: Stage, route: () => void) {
  waiting = false;
  try { route(); } catch (err) { closeStage(stage); throw err; }
}

async function dissolve(stage: Stage, ms: number) {
  if (current === stage) await ended(fade(stage.root, [1, 0], ms), ms);
  closeStage(stage);
}

function setPoster(stage: Stage, src: Source): Art {
  stage.poster = addArt(stage, srcOf(src.img), ratioOf(src.img));
  stage.box.style.transform = boxTransform(src.rect, stage.area);
  stage.root.style.opacity = '0';
  return stage.poster;
}

function setBackdrop(stage: Stage, key: string) {
  const url: string = state.byKey.get(key)?.backdrop || '';
  if (!url) return;
  stage.back = addArt(stage, url, 16 / 9);
  stage.back.el.style.opacity = '0';
}

function grow(stage: Stage, src: Source) {
  const { root, veil, scrim, area, back } = stage;
  root.style.opacity = '';
  if (back) void decoded(back.el, 4000).then((ok) => { if (ok && current === stage) fade(back.el, [0, 1], OPEN_MS * 0.55, OPEN_MS * 0.08); });
  fade(veil, [0, 1], OPEN_MS * 0.8);
  fade(scrim, [0, 1], OPEN_MS * 0.5, OPEN_MS * 0.5);
  return ended(zoom(stage, [src.rect, area], [src.radius, 0], OPEN_MS), OPEN_MS);
}

async function enter(src: Source, route: () => void) {
  waiting = true;
  const stage = openStage();
  const poster = setPoster(stage, src);
  setBackdrop(stage, src.key);
  await decoded(poster.el, DECODE_MS);
  if (current !== stage) return;
  await grow(stage, src);
  if (current !== stage) return;
  change(stage, route);
  const art = ficheArt();
  if (art && !loaded(art)) await decoded(art, FICHE_ART_MS);
  await painted();
  await dissolve(stage, REVEAL_MS);
}

function tileArt(key: string): HTMLImageElement | null {
  const seen = (img: HTMLImageElement | null) => (img && mostlyVisible(img) ? img : null);
  if (origin?.key === key && origin.img.isConnected && loaded(origin.img) && seen(origin.img)) return origin.img;
  for (const el of document.querySelectorAll(`[data-tile="${key}"], [data-open="${key}"]`)) {
    const img = seen(artOf(el));
    if (img) return img;
  }
  return null;
}

async function findTile(stage: Stage, key: string) {
  let img = tileArt(key);
  for (let i = 0; !img && !isHomeHash(state.curHash) && i < FIND_FRAMES && current === stage; i++) {
    await frame();
    img = tileArt(key);
  }
  if (!img) return null;
  stage.poster = addArt(stage, srcOf(img), ratioOf(img));
  stage.poster.el.style.opacity = '0';
  await decoded(stage.poster.el, DECODE_MS);
  return img;
}

async function shrink(stage: Stage, img: HTMLImageElement) {
  const media = frameOf(img);
  if (stage.poster) fade(stage.poster.el, [0, 1], CLOSE_MS * 0.5, CLOSE_MS * 0.2);
  fade(stage.scrim, [1, 0], CLOSE_MS * 0.35);
  fade(stage.veil, [1, 0], CLOSE_MS * 0.9);
  await ended(zoom(stage, [stage.area, rectOf(media)], [0, radiusOf(media)], CLOSE_MS), CLOSE_MS);
  await dissolve(stage, LAND_MS);
}

async function leave(key: string, art: HTMLImageElement, route: () => void) {
  waiting = true;
  const stage = openStage();
  const live = () => current === stage;
  const back = addArt(stage, srcOf(art), ratioOf(art));
  stage.back = back;
  stage.root.style.opacity = '0';
  await decoded(back.el, DECODE_MS);
  if (!live()) return;
  await ended(fade(stage.root, [0, 1], COVER_MS), COVER_MS);
  if (!live()) return;
  change(stage, route);
  const img = await findTile(stage, key);
  await painted();
  if (!live()) return;
  if (img?.isConnected) await shrink(stage, img);
  else await dissolve(stage, REVEAL_MS);
}

function interrupt(hash: string, route: () => void): boolean {
  if (!current) return false;
  closeStage(current);
  if (!waiting) return false;
  waiting = false;
  if (hash === state.curHash) state.popping = false;
  else route();
  return true;
}

const keyOfHash = (hash: string) => {
  const f = parseFicheHash(hash);
  return f ? `${f.type}:${f.id}` : '';
};

const startsAt = (src: Source | null, key: string): src is Source => !!src && src.key === key && performance.now() - src.at < CLICK_MS && src.rect.w >= 8;

function leavingArt(key: string, hash: string): HTMLImageElement | null {
  if (!key || !state.inDetail) return null;
  if (!isHomeHash(hash) && (origin?.key !== key || origin.hash !== hash)) return null;
  const art = ficheArt();
  return art && loaded(art) ? art : null;
}

function nav(route: () => void) {
  const hash = location.hash || '';
  browserScroll('auto');
  const src = clicked;
  clicked = null;
  if (interrupt(hash, route)) return;
  if (!motionOn() || document.hidden) { route(); return; }
  const to = keyOfHash(hash);
  if (to) {
    if (!startsAt(src, to)) { route(); return; }
    origin = { key: to, hash: state.curHash, img: src.card ? artOf(hv.tile) ?? src.img : src.img };
    void enter(src, route);
    return;
  }
  const left = keyOfHash(state.curHash);
  const art = leavingArt(left, hash);
  if (art) void leave(left, art, route);
  else route();
}

export function initFicheZoom(on: () => boolean) {
  motionOn = on;
  motionHooks.nav = nav;
}
