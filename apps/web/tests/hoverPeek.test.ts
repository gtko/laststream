// Ordinateur : la carte de survol passe la main à l'aperçu du haut de l'écran (ui/tvPeek.ts) quand il s'ouvre, le garde
// ouvert tant que la souris est dessus, le fait suivre l'affiche survolée et le ferme en sortant, au clic ailleurs, au
// défilement. Le crochet est un faux ici ; tvPeek.test.ts couvre l'aperçu lui-même.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/player/playerState', async (orig) => ({ ...(await orig<Record<string, unknown>>()), trailersAllowed: () => true }));

let H: typeof import('../src/ui/hover');
let state: any;
const hook = { opened: [] as HTMLElement[], closed: 0, open: true, el: null as HTMLElement | null };

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  window.matchMedia = ((q: string) => ({ matches: q.includes('hover'), media: q, addEventListener() {}, removeEventListener() {} })) as any;
  H = await import('../src/ui/hover');
  ({ state } = await import('../src/ui/state.js'));
  H.setPeekHook({
    open: (t) => { if (!hook.open) return false; hook.opened.push(t); hook.el = document.getElementById('tv-peek'); return true; },
    close: () => { hook.closed++; hook.el = null; },
    owns: (t) => !!hook.el && t instanceof Node && hook.el.contains(t),
    isOpen: () => !!hook.el,
    follows: (t) => !!t.closest('.row-section') && t.closest('.row-section') === hook.opened.at(-1)?.closest('.row-section'),
  });
});

function setup() {
  document.querySelectorAll('.tst').forEach((n) => n.remove());
  document.body.insertAdjacentHTML('beforeend',
    '<section class="row-section tst"><div class="row"><div class="card" data-tile="movie:1">A</div><div class="card" data-tile="movie:2">B</div></div>' +
    '<p class="out">ailleurs</p></section><section class="row-section tst"><div class="row"><div class="card" data-tile="movie:3">C</div></div></section><div id="tv-peek" class="tst"><span class="in">aperçu</span><button class="btn-in" type="button">x</button></div>');
  state.byKey.set('movie:1', { key: 'movie:1', name: 'A', type: 'movie' });
  state.byKey.set('movie:2', { key: 'movie:2', name: 'B', type: 'movie' });
  state.byKey.set('movie:3', { key: 'movie:3', name: 'C', type: 'movie' });
  return {
    c: document.querySelector('[data-tile="movie:3"]') as HTMLElement,
    a: document.querySelector('[data-tile="movie:1"]') as HTMLElement,
    b: document.querySelector('[data-tile="movie:2"]') as HTMLElement,
    inside: document.querySelector('#tv-peek .in') as HTMLElement,
    out: document.querySelector('.out') as HTMLElement,
  };
}
function over(el: Element) {
  const e = new MouseEvent('pointerover', { bubbles: true });
  Object.defineProperty(e, 'pointerType', { value: 'mouse' });
  el.dispatchEvent(e);
}

beforeEach(() => { vi.useFakeTimers(); hook.opened = []; hook.closed = 0; hook.open = true; hook.el = null; });
afterEach(() => { H.closeHover(); vi.useRealTimers(); });

describe('aperçu du haut à la place de la carte', () => {
  it('s’ouvre au survol, sans carte, et retient le titre pour Lecture', () => {
    const { a } = setup();
    over(a);
    vi.advanceTimersByTime(H.HOVER_OPEN_MS);
    expect(hook.opened).toEqual([a]);
    expect(document.getElementById('hovercard')).toBeNull();
    expect(H.hv.tile).toBe(a);
    expect(H.hv.key).toBe('movie:1');
  });

  it('pas la place : la carte de survol habituelle', () => {
    hook.open = false;
    const { a } = setup();
    over(a);
    vi.advanceTimersByTime(H.HOVER_OPEN_MS);
    expect(document.getElementById('hovercard')).not.toBeNull();
  });

  it('mode TV, pas la place pour l’aperçu : jamais la carte de survol du bureau', () => {
    hook.open = false;
    document.documentElement.dataset.device = 'tv';
    const { a } = setup();
    over(a);
    vi.advanceTimersByTime(H.HOVER_OPEN_MS);
    delete document.documentElement.dataset.device;
    expect(document.getElementById('hovercard')).toBeNull();
  });

  it('reste ouvert sur lui-même et sur l’affiche, suit l’affiche voisine, se ferme en sortant', () => {
    const { a, b, inside, out } = setup();
    over(a);
    vi.advanceTimersByTime(H.HOVER_OPEN_MS);
    over(out);
    expect(H.hv.closeTimer).not.toBeNull();
    over(inside);
    expect(H.hv.closeTimer).toBeNull();
    over(a);
    expect(H.hv.openTimer).toBeNull();
    over(b);
    vi.advanceTimersByTime(H.HOVER_SWAP_MS);
    expect(hook.opened).toEqual([a, b]);
    over(out);
    vi.advanceTimersByTime(H.HOVER_CLOSE_MS);
    expect(hook.closed).toBeGreaterThan(0);
    expect(H.hv.el).toBeNull();
  });

  it('clic dedans gardé, clic sur le fond = la tuile, clic ailleurs et défilement ferment', () => {
    const { a, inside, out } = setup();
    const clicked = vi.fn();
    a.addEventListener('click', clicked);
    over(a);
    vi.advanceTimersByTime(H.HOVER_OPEN_MS);
    inside.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(hook.closed).toBe(0);
    inside.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(clicked).toHaveBeenCalled();
    over(a);
    vi.advanceTimersByTime(H.HOVER_OPEN_MS);
    out.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(hook.el).toBeNull();
    over(a);
    vi.advanceTimersByTime(H.HOVER_OPEN_MS);
    window.dispatchEvent(new Event('scroll'));
    expect(hook.el).toBeNull();
    over(a);
    vi.advanceTimersByTime(H.HOVER_OPEN_MS);
    document.documentElement.dispatchEvent(new MouseEvent('mouseleave'));
    vi.advanceTimersByTime(H.HOVER_CLOSE_MS);
    expect(hook.el).toBeNull();
  });

  it('affiche d’une autre rangée : l’aperçu se ferme tout de suite, puis rouvre après le délai normal', () => {
    const { a, c } = setup();
    over(a);
    vi.advanceTimersByTime(H.HOVER_OPEN_MS);
    over(c);
    expect(hook.el).toBeNull();
    vi.advanceTimersByTime(H.HOVER_SWAP_MS);
    expect(hook.opened).toEqual([a]);
    vi.advanceTimersByTime(H.HOVER_OPEN_MS);
    expect(hook.opened).toEqual([a, c]);
  });

  it('focus qui passe de l’affiche à l’aperçu : il reste', () => {
    const { a } = setup();
    over(a);
    vi.advanceTimersByTime(H.HOVER_OPEN_MS);
    a.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.querySelector('#tv-peek .btn-in') }));
    expect(hook.closed).toBe(0);
  });
});
