// Défilement doux de la télécommande : rattrape une cible qui change sans repartir de l'arrêt.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { glideTo, springStep } from '../src/remote/glide';

/** Boîte qui défile, sans mise en page (jsdom) : la position est celle qu'on écrit, bornée à [0, max]. */
function box(max = 5000): Element {
  let top = 0;
  let left = 0;
  const el = document.createElement('div');
  Object.defineProperty(el, 'scrollTop', { get: () => top, set: (v: number) => { top = Math.max(0, Math.min(max, v)); } });
  Object.defineProperty(el, 'scrollLeft', { get: () => left, set: (v: number) => { left = Math.max(0, Math.min(max, v)); } });
  return el;
}

/** requestAnimationFrame à la main : une image toutes les 16 ms. */
function frames(): { run: (n: number) => void } {
  let queue: FrameRequestCallback[] = [];
  let now = performance.now();
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { queue.push(cb); return queue.length; });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
  return {
    run: (n) => {
      for (let i = 0; i < n && queue.length; i++) {
        now += 16;
        const q = queue;
        queue = [];
        q.forEach((cb) => cb(now));
      }
    },
  };
}

afterEach(() => vi.restoreAllMocks());

describe('glissement doux', () => {
  it('ressort amorti : avance vers la cible, sans la dépasser, et garde sa vitesse', () => {
    let st = { pos: 0, v: 0 };
    let max = 0;
    for (let i = 0; i < 100; i++) { st = springStep(st, 500, 16); max = Math.max(max, st.pos); }
    expect(max).toBeLessThanOrEqual(500.5);
    expect(st.pos).toBeGreaterThan(499);
    expect(springStep({ pos: 0, v: 0 }, 500, -10)).toEqual({ pos: 0, v: 0 });
    // Pas énorme (image perdue) : borné, pas d'emballement.
    expect(Math.abs(springStep({ pos: 0, v: 0 }, 500, 5000).pos)).toBeLessThan(500);
  });

  it('arrive à la cible, sans la dépasser', () => {
    const f = frames();
    const el = box();
    glideTo(el, 'top', 600);
    f.run(3);
    const mid = el.scrollTop;
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(600);
    f.run(100);
    expect(el.scrollTop).toBe(600);
  });

  it('animation figée depuis longtemps : relancée', () => {
    const f = frames();
    const el = box();
    glideTo(el, 'top', 300);
    const now = performance.now();
    vi.spyOn(performance, 'now').mockReturnValue(now + 1000);
    glideTo(el, 'top', 500);
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(2);
    vi.mocked(performance.now).mockRestore();
    f.run(300);
    expect(el.scrollTop).toBe(500);
  });

  it('cible changée en route (touche maintenue) : une seule animation, qui continue sans revenir en arrière', () => {
    const f = frames();
    const el = box();
    glideTo(el, 'left', 400);
    f.run(4);
    const before = el.scrollLeft;
    glideTo(el, 'left', 900);
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(5); // pas de seconde boucle
    f.run(1);
    expect(el.scrollLeft).toBeGreaterThan(before);
    f.run(200);
    expect(el.scrollLeft).toBe(900);
  });

  it('bord atteint : arrêt ; mouvements réduits : saut direct', () => {
    const f = frames();
    const el = box(100);
    glideTo(el, 'top', 800);
    f.run(200);
    expect(el.scrollTop).toBe(100);
    const had = window.matchMedia;
    window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
    try {
      glideTo(el, 'top', 30);
      expect(el.scrollTop).toBe(30);
    } finally { window.matchMedia = had; }
  });
});
