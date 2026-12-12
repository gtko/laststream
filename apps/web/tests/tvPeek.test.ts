// Aperçu façon Netflix du mode TV (maquette B) : ouverture après un arrêt sur une vignette, rangée posée en bas de l'écran,
// titre voisin suivi, fermeture hors des vignettes / Retour / OK, détail (logo, notes, résumé) puis bande-annonce muette.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  detail: null as any,
  trailers: true,
  glides: [] as number[],
  guard: null as any,
  ended: null as null | (() => void),
  playing: null as null | (() => void),
  posted: [] as string[],
}));

vi.mock('../src/ui/catalog', () => ({ getDetail: () => Promise.resolve(h.detail) }));
vi.mock('../src/ui/constants', () => ({ REDUCE: false, STILL: false, ambientOn: () => true }));
vi.mock('../src/ui/hover', () => ({
  hoverTileOf: (t: EventTarget | null) => (t instanceof Element ? t.closest('[data-tile]') : null),
  hoverMeta: (it: any, d: any) => [it.year, d.runtime].filter(Boolean).join(' · '),
}));
vi.mock('../src/ui/preview', () => ({
  ambientSrc: (k: string) => 'https://www.youtube-nocookie.com/embed/' + k + '?x=1',
  noCaptions: () => {},
  postYT: (_f: unknown, fn: string) => { h.posted.push(fn); },
  stopPreview: () => {},
  whenEnded: (_f: unknown, cb: () => void) => { h.ended = cb; return () => {}; },
  whenPlaying: (_f: unknown, cb: () => void) => { h.playing = cb; return () => {}; },
}));
vi.mock('../src/ui/ratings', () => ({ summaryChip: (_r: unknown, fb: number) => (fb ? '<li class="rate">' + fb + '</li>' : '') }));
vi.mock('../src/ui/trailerFallback', () => ({ guardAmbient: (_f: unknown, _d: unknown, _k: string, o: any) => { h.guard = o; return () => {}; } }));
vi.mock('../src/player/playerState', () => ({ trailersAllowed: () => h.trailers }));
vi.mock('../src/remote/glide', () => ({ glideTo: (_el: Element, _a: string, v: number) => { h.glides.push(v); } }));

import { state } from '../src/ui/state.js';
import {
  MIN_STAGE, PEEK_OPEN_MS, PEEK_SWAP_MS, PEEK_TRAILER_MS, bottomScroll, closePeek, onPeekFocus, onPeekKey, peekHTML, pk,
  rowLabel, showPeek, stageHeight, startTvPeek,
} from '../src/ui/tvPeek';

const box = (top: number, height: number) => ({ left: 0, top, width: 200, height, right: 200, bottom: top + height, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;

function page(rowTop = 600, tileTop = 650) {
  document.body.innerHTML =
    '<main id="app"><section class="row-section" id="r1"><h2 class="row-title">Recommandé pour toi <a class="row-link" href="#/x">Tout voir</a></h2>' +
    '<div class="row"><div tabindex="0" data-tile="movie:1">A</div><div tabindex="0" data-tile="movie:2">B</div></div></section>' +
    '<button id="hero-btn">Lecture</button></main>';
  const row = document.getElementById('r1') as HTMLElement;
  row.getBoundingClientRect = () => box(rowTop, 400);
  document.querySelectorAll<HTMLElement>('[data-tile]').forEach((t) => { t.getBoundingClientRect = () => box(tileTop, 300); });
  return { a: document.querySelector('[data-tile="movie:1"]') as HTMLElement, b: document.querySelector('[data-tile="movie:2"]') as HTMLElement };
}
const focus = (el: Element) => onPeekFocus({ target: el } as unknown as FocusEvent);
const key = (k: string) => {
  const e = new KeyboardEvent('keydown', { key: k, cancelable: true });
  onPeekKey(e);
  return e;
};

beforeEach(() => {
  vi.useFakeTimers();
  document.documentElement.dataset.device = 'tv';
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1080 });
  Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 5000 });
  state.byKey.set('movie:1', { key: 'movie:1', name: 'Le Dernier Cartographe', type: 'movie', year: '2025', backdrop: '/b1.jpg', overview: 'Une terre qui disparaît.', reason: 'Parce que tu as aimé Sélène', vote: '7,9' });
  state.byKey.set('movie:2', { key: 'movie:2', name: 'Horizon <vert>', type: 'tv', year: '2024' });
  h.detail = { logo: '/logo.png', runtime: '2 h 11', ratings: null, trailer: 'yt1', overview: 'Résumé du détail.', backdrop: '/b2.jpg' };
  h.trailers = true;
  h.glides = [];
  h.posted = [];
});
afterEach(() => {
  closePeek();
  vi.runAllTimers();
  vi.useRealTimers();
  delete document.documentElement.dataset.device;
});

describe('calculs', () => {
  it('pose le bas de la vignette en bas de l’écran, borné à la page', () => {
    expect(bottomScroll({ scroll: 100, bottom: 900, view: 1080, max: 4000 })).toBe(0);
    expect(bottomScroll({ scroll: 100, bottom: 1200, view: 1080, max: 4000 })).toBe(248);
    expect(bottomScroll({ scroll: 3900, bottom: 1600, view: 1080, max: 4000, gap: 0 })).toBe(4000);
  });
  it('hauteur de la scène = haut de la rangée après défilement', () => {
    expect(stageHeight(700, 100)).toBe(600);
    expect(stageHeight(50, 100)).toBe(0);
  });
  it('titre de la rangée sans son lien', () => {
    page();
    expect(rowLabel(document.getElementById('r1'))).toBe('Recommandé pour toi');
    expect(rowLabel(null)).toBe('');
    expect(rowLabel(document.createElement('div'))).toBe('');
  });
  it('HTML échappé, résumé masqué sans texte', () => {
    const html = peekHTML(state.byKey.get('movie:2'), '');
    expect(html).toContain('Horizon &lt;vert&gt;');
    expect(html).toContain('<p class="tp-ov" hidden>');
    expect(html).not.toContain('tp-eyebrow');
    expect(peekHTML(state.byKey.get('movie:1'), 'Rangée')).toContain('tp-reason');
  });
});

describe('ouverture et suivi', () => {
  it('s’ouvre après l’arrêt sur la vignette, rangée en bas, puis logo, notes et bande-annonce', async () => {
    const { a } = page(600, 650);
    focus(a);
    expect(pk.el).toBeNull();
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    const el = document.getElementById('tv-peek') as HTMLElement;
    expect(el).not.toBeNull();
    expect(document.documentElement.classList.contains('tv-peek-on')).toBe(true);
    // Vignette 650 → 950, posée à 1080 - 28 : la page descend de 0 (déjà en place) ; scène = haut de la rangée.
    expect(el.style.height).toBe('600px');
    expect(el.querySelector('.tp-eyebrow')?.textContent).toBe('Recommandé pour toi');
    await vi.advanceTimersByTimeAsync(0);
    expect(el.querySelector('.tp-logo')).not.toBeNull();
    expect(el.querySelector('.tp-rates')?.hasAttribute('hidden')).toBe(false);
    expect(el.querySelector('.tp-meta')?.textContent).toBe('2025 · 2 h 11');
    vi.advanceTimersByTime(PEEK_TRAILER_MS);
    const fr = el.querySelector('.tp-video iframe') as HTMLIFrameElement;
    expect(fr.src).toContain('start=20');
    fr.dispatchEvent(new Event('load'));
    expect(h.posted).toEqual(['mute', 'playVideo']);
    h.playing?.();
    expect(el.querySelector('.tp-video')?.classList.contains('is-on')).toBe(true);
    h.ended?.();
    expect(h.posted).toContain('seekTo');
    h.guard.onSwap();
    expect(el.querySelector('.tp-video')?.classList.contains('is-on')).toBe(false);
    h.guard.onReload();
    h.guard.onExhausted();
    expect(el.querySelector('.tp-video iframe')).toBeNull();
  });

  it('défile pour poser la rangée en bas quand elle est plus haut', () => {
    const { a } = page(300, 350);
    focus(a);
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    expect(h.glides).toEqual([]);
    const low = page(900, 950);
    focus(low.a);
    vi.advanceTimersByTime(PEEK_SWAP_MS);
    expect(h.glides.at(-1)).toBe(198);
  });

  it('titre voisin : le contenu suit sans refermer, détail sans logo ni image du catalogue', async () => {
    const { a, b } = page();
    focus(a);
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    const el = pk.el;
    h.detail = { ratings: null, backdrop: '/b2.jpg', overview: 'Résumé du détail.' };
    focus(b);
    expect(pk.key).toBe('movie:1');
    vi.advanceTimersByTime(PEEK_SWAP_MS);
    expect(pk.el).toBe(el);
    expect(pk.key).toBe('movie:2');
    await vi.advanceTimersByTimeAsync(0);
    expect(el?.querySelector('.tp-bg img')?.getAttribute('src')).toBe('/b2.jpg');
    expect(el?.querySelector('.tp-ov')?.textContent).toBe('Résumé du détail.');
    expect(el?.querySelector('.tp-rates')?.hasAttribute('hidden')).toBe(true);
    showPeek(b); // même titre : rien ne change
    expect(pk.key).toBe('movie:2');
  });

  it('pas de bande-annonce si elles sont coupées (profil, réglage)', async () => {
    h.trailers = false;
    const { a } = page();
    focus(a);
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    await vi.advanceTimersByTimeAsync(PEEK_TRAILER_MS);
    expect(pk.el?.querySelector('iframe')).toBeNull();
  });

  it('rien sans la place au-dessus de la rangée, hors rangée ou hors mode TV', () => {
    const { a } = page(MIN_STAGE - 20, 400);
    focus(a);
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    expect(pk.el).toBeNull();
    const loose = document.createElement('div');
    loose.dataset.tile = 'movie:1';
    document.body.appendChild(loose);
    focus(loose);
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    expect(pk.el).toBeNull();
    showPeek(loose);
    expect(pk.el).toBeNull();
    delete document.documentElement.dataset.device;
    focus(page().a);
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    expect(pk.el).toBeNull();
  });
});

describe('fermeture', () => {
  it('focus hors des vignettes : l’aperçu se ferme et disparaît', () => {
    const { a } = page();
    focus(a);
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    focus(document.getElementById('hero-btn') as Element);
    expect(pk.el).toBeNull();
    expect(document.documentElement.classList.contains('tv-peek-on')).toBe(false);
    vi.advanceTimersByTime(400);
    expect(document.getElementById('tv-peek')).toBeNull();
  });

  it('Retour ferme l’aperçu sans quitter la page ; OK le ferme ; sans aperçu, rien', () => {
    const { a } = page();
    expect(key('Escape').defaultPrevented).toBe(false);
    focus(a);
    expect(key('Escape').defaultPrevented).toBe(false); // seulement programmé : annulé, la page garde Retour
    expect(pk.openTimer).toBeNull();
    focus(a);
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    expect(key('ArrowLeft').defaultPrevented).toBe(false);
    expect(pk.el).not.toBeNull();
    expect(key('Escape').defaultPrevented).toBe(true);
    expect(pk.el).toBeNull();
    focus(a);
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    key('Enter');
    expect(pk.el).toBeNull();
  });

  it('démarrage unique, changement de page', () => {
    startTvPeek();
    startTvPeek();
    const { a } = page();
    a.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    expect(pk.el).not.toBeNull();
    window.dispatchEvent(new Event('hashchange'));
    expect(pk.el).toBeNull();
  });
});
