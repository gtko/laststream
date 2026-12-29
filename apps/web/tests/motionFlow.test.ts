// Mouvement de l'interface (ui/motion) : appui à la souris, au doigt et au clavier (enfoncement + onde), apparition des
// blocs et des images, transitions d'écran et barre de progression. jsdom n'anime rien : Element.animate est simulé.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

interface FakeAnim { keyframes: unknown; cancel: () => void; onfinish: (() => void) | null }
const anims: FakeAnim[] = [];
let ioCallback: ((entries: { isIntersecting: boolean; target: Element }[]) => void) | null = null;
const observed: Element[] = [];

class FakeIO {
  constructor(cb: (entries: { isIntersecting: boolean; target: Element }[]) => void) { ioCallback = cb; }
  observe(el: Element) { observed.push(el); }
  unobserve() { /* rien */ }
  disconnect() { /* rien */ }
}

let motion: typeof import('../src/ui/motion');
let hooks: typeof import('../src/ui/motionHooks').motionHooks;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

function ptr(type: string, el: Element, o: { id?: number; kind?: string; x?: number; y?: number } = {}) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: o.x ?? 10, clientY: o.y ?? 10 });
  Object.defineProperties(e, {
    pointerId: { value: o.id ?? 1 },
    pointerType: { value: o.kind ?? 'mouse' },
    isPrimary: { value: true },
  });
  el.dispatchEvent(e);
}

function box(el: HTMLElement, w = 120, h = 40) {
  el.getBoundingClientRect = () => ({ left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  return el;
}

/** Termine toutes les animations en attente (onfinish), plusieurs fois pour les chaînes fin → fondu. */
function finishAll() {
  for (let i = 0; i < 3; i++) for (const a of anims.slice()) { const f = a.onfinish; a.onfinish = null; f?.(); }
}

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  vi.stubGlobal('CSS', { supports: () => true, escape: (s: string) => s });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal('IntersectionObserver', FakeIO);
  Element.prototype.animate = function animate(keyframes: unknown) {
    const a: FakeAnim = { keyframes, cancel: () => undefined, onfinish: null };
    anims.push(a);
    return a as unknown as Animation;
  } as typeof Element.prototype.animate;
  motion = await import('../src/ui/motion');
  ({ motionHooks: hooks } = await import('../src/ui/motionHooks'));
});

describe('mouvement de l’interface', () => {
  it('actif hors mouvement réduit et branché sur les points d’accroche', () => {
    expect(motion.motionOn()).toBe(true);
    expect(hooks.enterView).toBe(motion.enterView);
    expect(hooks.returnView).toBe(motion.returnView);
    expect(hooks.navProgress).toBe(motion.navProgress);
  });

  it('souris : enfoncement, onde au point touché, effacement au relâchement', async () => {
    const b = box(document.createElement('button'));
    b.append(Object.assign(document.createElement('span'), { textContent: 'Lire' }));
    document.body.append(b);
    ptr('pointerdown', b);
    expect(b.querySelector('.m-ripples .m-ripple')).not.toBeNull();
    // Un second appui relâche le premier.
    ptr('pointerdown', b, { id: 2 });
    ptr('pointerup', b, { id: 2 });
    await wait(300);
    finishAll();
    expect(b.querySelector('.m-ripple')).toBeNull();
    b.remove();
  });

  it('doigt : rien tant que le geste est incertain, tap court confirmé, glissement annulé', async () => {
    const card = box(document.createElement('div'));
    card.className = 'card';
    const media = box(document.createElement('div'));
    media.className = 'card-media';
    const abs = document.createElement('i');
    abs.style.position = 'absolute';
    media.append(abs);
    card.append(media);
    document.body.append(card);
    // Jaquette avec un enfant positionné : pas d'onde, l'enfoncement reste.
    ptr('pointerdown', card, { kind: 'touch', id: 5 });
    expect(card.querySelector('.m-ripples')).toBeNull();
    ptr('pointerup', card, { kind: 'touch', id: 5 });
    expect(card.querySelector('.m-ripples')).toBeNull();
    abs.remove();
    // Tap plus long que l'attente : l'onde part pendant l'appui.
    ptr('pointerdown', card, { kind: 'touch', id: 6 });
    await wait(90);
    expect(media.querySelector('.m-ripple')).not.toBeNull();
    // Glissement franc du doigt : relâché sans attendre ; un autre pointeur est ignoré.
    ptr('pointermove', card, { kind: 'touch', id: 9, x: 80 });
    ptr('pointermove', card, { kind: 'touch', id: 6, x: 80 });
    ptr('pointerup', card, { kind: 'touch', id: 6 });
    ptr('pointercancel', card, { kind: 'touch', id: 6 });
    card.remove();
  });

  it('clavier : Entrée sur un bouton lance une onde depuis le centre', async () => {
    const b = box(document.createElement('button'));
    document.body.append(b);
    b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(b.querySelector('.m-ripple')).not.toBeNull();
    // Bouton désactivé et petit élément : rien.
    const off = box(document.createElement('button'), 4, 4) as HTMLButtonElement;
    off.disabled = true;
    document.body.append(off);
    off.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    const tiny = box(document.createElement('button'), 4, 4);
    document.body.append(tiny);
    tiny.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(tiny.querySelector('.m-ripples')).toBeNull();
    await wait(200);
    b.remove(); off.remove(); tiny.remove();
  });

  it('apparition : blocs en fondu à l’entrée dans l’écran, images en fondu au chargement', async () => {
    const sec = document.createElement('section');
    sec.className = 'row-section';
    const media = document.createElement('div');
    media.className = 'card-media';
    const img = document.createElement('img');
    const bad = document.createElement('img');
    media.append(img);
    sec.append(media);
    const other = document.createElement('div');
    other.className = 'card-media';
    other.append(bad);
    document.body.append(sec, other);
    await tick();
    expect(sec.classList.contains('m-pre')).toBe(true);
    expect(observed).toContain(sec);
    expect(img.classList.contains('m-img')).toBe(true);
    img.dispatchEvent(new Event('load'));
    expect(img.classList.contains('m-loaded')).toBe(true);
    bad.dispatchEvent(new Event('error'));
    expect(bad.classList.contains('m-img')).toBe(false);
    ioCallback?.([{ isIntersecting: false, target: sec }, { isIntersecting: true, target: sec }]);
    expect(sec.classList.contains('m-in')).toBe(true);
    const other2 = document.createElement('i');
    sec.dispatchEvent(Object.assign(new Event('animationend'), {}));
    other2.dispatchEvent(new Event('animationend'));
    expect(sec.classList.contains('m-in')).toBe(false);
    sec.remove(); other.remove();
  });

  it('écrans : fondu à l’ouverture, retour sans rien faire remonter', async () => {
    const view = document.createElement('div');
    const n = anims.length;
    motion.enterView(view);
    expect(anims.length).toBe(n + 1);
    motion.enterView(null);
    const pre = document.createElement('section');
    pre.className = 'row-section m-pre';
    view.append(pre);
    motion.returnView(view);
    expect(pre.classList.contains('m-pre')).toBe(false);
    motion.returnView(null);
    // Juste après un retour, les blocs ajoutés s'affichent tels quels.
    const late = document.createElement('section');
    late.className = 'row-section';
    document.body.append(late);
    await tick();
    expect(late.classList.contains('m-pre')).toBe(false);
    late.remove();
  });

  it('changement d’écran : la barre commune ne clignote pas, le reste apparaît en fondu', () => {
    const view = document.createElement('div');
    view.innerHTML = '<div class="shell-top"><header class="topbar"></header><div id="tabs"></div></div><main id="content"></main>';
    const faded: Element[] = [];
    view.querySelectorAll('*').forEach((el) => { el.animate = () => { faded.push(el); return {} as Animation; }; });
    view.animate = () => { faded.push(view); return {} as Animation; };
    motion.enterView(view);
    expect(faded.map((el) => el.id)).toEqual(['tabs', 'content']);
  });

  it('barre de progression : visible après 120 ms, terminée puis effacée', async () => {
    const end = motion.navProgress();
    const end2 = motion.navProgress();
    await wait(160);
    const bar = document.querySelector('.m-progress') as HTMLElement;
    expect(bar.classList.contains('is-on')).toBe(true);
    end2();
    end2();
    expect(bar.classList.contains('is-on')).toBe(true);
    end();
    finishAll();
    expect(bar.classList.contains('is-on')).toBe(false);
    // Chargement rapide : la barre n'apparaît pas.
    motion.navProgress()();
    await wait(160);
    expect(bar.classList.contains('is-on')).toBe(false);
  });
});
