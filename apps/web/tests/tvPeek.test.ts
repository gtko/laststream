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
  hook: null as any,
  asked: [] as string[],
}));

vi.mock('../src/ui/catalog', () => ({ getDetail: (it: any) => { h.asked.push(it.key); return Promise.resolve(h.detail); } }));
vi.mock('../src/ui/constants', () => ({ REDUCE: false, STILL: false, ambientOn: () => true }));
vi.mock('../src/ui/hover', () => ({
  hoverTileOf: (t: EventTarget | null) => (t instanceof Element ? t.closest('[data-tile]') : null),
  hoverMeta: (it: any, d: any) => [it.year, d.runtime].filter(Boolean).join(' · '),
  setPeekHook: (hk: any) => { h.hook = hk; },
}));
vi.mock('../src/ui/library', () => ({ inLib: (k: string) => k === 'movie:2', libButton: (on: boolean) => ({ tip: on ? 'Retirer' : 'Ajouter', label: on ? 'Retirer' : 'Ajouter', icon: '<svg></svg>' }) }));
vi.mock('../src/ui/preview', () => ({
  ambientSrc: (k: string) => 'https://www.youtube-nocookie.com/embed/' + k + '?x=1',
  noCaptions: () => {},
  paintSound: (el: HTMLElement, muted: boolean) => { el.setAttribute('aria-pressed', String(!muted)); },
  postYT: (_f: unknown, fn: string) => { h.posted.push(fn); },
  setPreviewSound: (_f: unknown, on: boolean) => { h.posted.push(on ? 'unMute' : 'mute'); },
  stopPreview: () => {},
  whenEnded: (_f: unknown, cb: () => void) => { h.ended = cb; return () => {}; },
  whenPlaying: (_f: unknown, cb: () => void) => { h.playing = cb; return () => {}; },
}));
vi.mock('../src/ui/ratings', () => ({ summaryChip: (_r: unknown, fb: number) => (fb ? '<li class="rate">' + fb + '</li>' : '') }));
vi.mock('../src/ui/trailerFallback', () => ({ guardAmbient: (_f: unknown, _d: unknown, _k: string, o: any) => { h.guard = o; return () => {}; } }));
vi.mock('../src/player/playerState', () => ({ trailersAllowed: () => h.trailers }));
vi.mock('../src/remote/glide', () => ({ glideTo: (_el: Element, _a: string, v: number) => { h.glides.push(v); } }));

import { state } from '../src/ui/state';
import {
  MIN_STAGE, PEEK_OPEN_MS, PEEK_SWAP_MS, PEEK_TRAILER_MS, bottomScroll, closePeek, onPeekFocus, onPeekKey, peekHTML, pk, bgImages, hdUrl, onHdLoad,
  layoutSpan, mouseStage, peekActions, peekSound, togglePeekSound, rowLabel, showPeek, stageHeight, startDeskPeek, startTvPeek,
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
  h.detail = { logo: '/logo.png', runtime: '2 h 11', ratings: null, vote: '7,9', votes: 120, trailer: 'yt1', overview: 'Résumé du détail.', backdrop: '/b2.jpg' };
  h.trailers = true;
  h.glides = [];
  h.posted = [];
  h.asked = [];
});
afterEach(() => {
  closePeek();
  vi.runAllTimers();
  vi.useRealTimers();
  delete document.documentElement.dataset.device;
});

/** Largeur d'écran vue par l'aperçu au survol (media query de 1024 px). */
const wideScreen = (wide: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: wide, addEventListener: () => undefined }));
afterEach(() => vi.unstubAllGlobals());

describe('calculs', () => {
  it('pose le bas de la vignette en bas de l’écran, borné à la page', () => {
    expect(bottomScroll({ scroll: 100, bottom: 900, view: 1080, max: 4000 })).toBe(0);
    expect(bottomScroll({ scroll: 100, bottom: 1200, view: 1080, max: 4000 })).toBe(248);
    expect(bottomScroll({ scroll: 3900, bottom: 1600, view: 1080, max: 4000, gap: 0 })).toBe(4000);
  });
  it('hauteur de la scène = haut de la rangée après défilement', () => {
    expect(stageHeight(700, 100)).toBe(600);
    // Vignette agrandie (scale 1.08 centré) : même haut / bas que non agrandie, donc pas de sursaut vertical.
    expect(layoutSpan({ top: 492, bottom: 708 }, 200)).toEqual({ top: 500, bottom: 700 });
    expect(layoutSpan({ top: 500, bottom: 700 }, 0)).toEqual({ top: 500, bottom: 700 });
    expect(layoutSpan({ top: 500, bottom: 700 }, 200)).toEqual({ top: 500, bottom: 700 });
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

describe('fluidité', () => {
  it('demande le détail dès le focus, avant l’ouverture', () => {
    const { a } = page(600, 650);
    focus(a);
    expect(h.asked).toEqual(['movie:1']);
    expect(pk.el).toBeNull();
  });
  it('sans image de fond : l’affiche floutée, puis l’image du détail par-dessus', async () => {
    state.byKey.set('movie:2', { key: 'movie:2', name: 'Horizon', type: 'tv', poster: '/p2.jpg' });
    const { b } = page(600, 650);
    focus(b);
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    const el = document.getElementById('tv-peek') as HTMLElement;
    expect(el.querySelector('.tp-bg img.tp-poster')?.getAttribute('src')).toBe('/p2.jpg');
    await vi.advanceTimersByTimeAsync(0);
    expect(el.querySelector('.tp-bg img:not(.tp-old)')?.getAttribute('src')).toBe('/b2.jpg');
    vi.advanceTimersByTime(600);
    expect(el.querySelector('.tp-poster')).toBeNull();
  });
  it('à la fermeture, la vidéo est mise en pause tout de suite', async () => {
    const { a } = page(600, 650);
    focus(a);
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    await vi.advanceTimersByTimeAsync(PEEK_TRAILER_MS);
    expect(document.querySelector('#tv-peek .tp-video iframe')).not.toBeNull();
    h.posted = [];
    closePeek();
    expect(h.posted).toContain('pauseVideo');
  });
  it('aucun flou plein écran sur le voile (recalculé à chaque image)', () => {
    expect(peekHTML(state.byKey.get('movie:1'), '')).not.toContain('tp-blur');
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
    // Autre rangée (en montant ou en descendant) : l'aperçu se ferme net, puis rouvre après l'arrêt habituel.
    const low = page(900, 950);
    focus(low.a);
    expect(pk.el).toBeNull();
    vi.advanceTimersByTime(PEEK_SWAP_MS);
    expect(pk.el).toBeNull();
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    expect(h.glides.at(-1)).toBe(198);
    // Passage direct à une autre rangée (survol) : la marque tp-row change de rangée.
    const first = document.getElementById('r1') as HTMLElement;
    first.insertAdjacentHTML('afterend', '<section class="row-section" id="r2"><div class="row"><div tabindex="0" data-tile="movie:2">B</div></div></section>');
    const other = document.querySelector('#r2 [data-tile]') as HTMLElement;
    other.getBoundingClientRect = () => box(950, 300);
    (document.getElementById('r2') as HTMLElement).getBoundingClientRect = () => box(900, 400);
    expect(showPeek(other)).toBe(true);
    expect(first.classList.contains('tp-row')).toBe(false);
    expect(document.getElementById('r2')?.classList.contains('tp-row')).toBe(true);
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
    expect(el?.querySelector('.tp-bg img:not(.tp-old)')?.getAttribute('src')).toBe('/b2.jpg');
    expect(el?.querySelector('.tp-ov')?.textContent).toBe('Résumé du détail.');
    expect(el?.querySelector('.tp-rates')?.hasAttribute('hidden')).toBe(true);
    showPeek(b); // même titre : rien ne change
    expect(pk.key).toBe('movie:2');
    // Rangée marquée pour que la navigation ne fasse plus défiler la page à chaque pas ; marque retirée à la fermeture.
    const row = document.getElementById('r1') as HTMLElement;
    expect(row.classList.contains('tp-row')).toBe(true);
    closePeek();
    expect(row.classList.contains('tp-row')).toBe(false);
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
    document.body.insertAdjacentHTML('beforeend', '<div class="tvs"></div>'); // recherche TV : le clavier resterait caché
    document.querySelector('.tvs')?.appendChild(loose);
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

describe('ordinateur (survol)', () => {
  it('scène au-dessus de l’affiche, sans défilement ; trop basse : rien', () => {
    expect(mouseStage(500)).toBe(492);
    expect(mouseStage(MIN_STAGE)).toBeNull();
  });
  it('boutons Lecture, Ma liste (état), Plus d’infos', () => {
    expect(peekActions('movie:1')).toContain('data-play');
    expect(peekActions('movie:1')).toContain('aria-pressed="false"');
    expect(peekActions('movie:2')).toContain('is-on');
    expect(peekActions('movie:2')).toContain('data-open="movie:2"');
  });
  it('crochet de la carte de survol : sur un écran large d’ordinateur, toujours en mode TV', () => {
    startDeskPeek();
    startDeskPeek();
    const hk = h.hook;
    const { a } = page(600, 650);
    delete document.documentElement.dataset.device;
    wideScreen(false);
    expect(hk.open(a)).toBe(false); // écran étroit
    wideScreen(true);
    expect(hk.open(a)).toBe(true);
    expect(h.glides).toEqual([]);
    const el = pk.el as HTMLElement;
    expect(el.classList.contains('is-mouse')).toBe(true);
    expect(el.style.height).toBe('642px');
    expect(el.querySelector('.tp-actions')).not.toBeNull();
    expect(hk.isOpen()).toBe(true);
    expect(hk.owns(el.querySelector('.tp-title'))).toBe(true);
    expect(hk.owns(a)).toBe(false);
    expect(hk.open(a)).toBe(true); // même titre
    hk.close();
    expect(hk.isOpen()).toBe(false);
    expect(hk.owns(a)).toBe(false);
    wideScreen(false);
    document.documentElement.dataset.device = 'tv'; // souris en interface TV : aperçu quand même
    expect(hk.open(a)).toBe(true);
    expect(pk.el?.classList.contains('is-mouse')).toBe(true);
  });

  it('mode TV : l’aperçu ouvert à la télécommande ne se ferme pas par la carte de survol (défilement, clic)', () => {
    startDeskPeek();
    const hk = h.hook;
    const { a } = page(600, 650);
    focus(a);
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    expect(pk.el).not.toBeNull();
    expect(hk.isOpen()).toBe(false);
    expect(hk.owns(pk.el?.querySelector('.tp-title') ?? null)).toBe(false);
    hk.close(); // hover.ts au défilement provoqué par l'aperçu lui-même
    expect(pk.el).not.toBeNull();
  });
});

describe('son de la bande-annonce', () => {
  async function playing() {
    const { a, b } = page();
    focus(a);
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    await vi.advanceTimersByTimeAsync(PEEK_TRAILER_MS);
    const el = pk.el as HTMLElement;
    (el.querySelector('.tp-video iframe') as HTMLIFrameElement).dispatchEvent(new Event('load'));
    h.playing?.(); // l'image apparaît
    return { el, a, b };
  }
  beforeEach(() => localStorage.removeItem('laststream.peek.sound'));

  it('le son ne part pas avant l’image : muette tant que la vidéo est cachée', async () => {
    localStorage.setItem('laststream.peek.sound', '1');
    const { a } = page();
    focus(a);
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    await vi.advanceTimersByTimeAsync(PEEK_TRAILER_MS);
    const el = pk.el as HTMLElement;
    (el.querySelector('.tp-video iframe') as HTMLIFrameElement).dispatchEvent(new Event('load'));
    expect(h.posted).toContain('mute');
    expect(h.posted).not.toContain('unMute');
    key('m'); // coupé puis remis pendant l'attente : seulement retenu
    key('m');
    expect(h.posted).not.toContain('unMute');
    h.playing?.();
    expect(el.querySelector('.tp-video')?.classList.contains('is-on')).toBe(true);
    expect(h.posted.at(-1)).toBe('unMute');
  });

  it('TV : rappel de la touche, Lecture/Pause ou Espace remet et recoupe le son, choix gardé', async () => {
    expect(key(' ').defaultPrevented).toBe(false); // pas d'aperçu : la touche reste à la page
    const { el } = await playing();
    const hint = el.querySelector('.tp-sound-hint') as HTMLElement;
    expect(hint.hidden).toBe(false);
    expect(hint.textContent).toContain('Activer le son');
    expect(key('MediaPlayPause').defaultPrevented).toBe(true);
    expect(peekSound()).toBe(true);
    expect(h.posted.at(-1)).toBe('unMute');
    expect(hint.textContent).toContain('Couper le son');
    key('m');
    expect(peekSound()).toBe(false);
    expect(h.posted.at(-1)).toBe('mute');
  });

  it('le choix vaut pour l’aperçu suivant', async () => {
    localStorage.setItem('laststream.peek.sound', '1');
    await playing();
    expect(h.posted).toContain('unMute');
  });

  it('ordinateur : bouton son dans l’aperçu, rappel de touche masqué', async () => {
    startDeskPeek();
    delete document.documentElement.dataset.device;
    wideScreen(true);
    const { a } = page(600, 650);
    h.hook.open(a);
    await vi.advanceTimersByTimeAsync(PEEK_TRAILER_MS);
    const el = pk.el as HTMLElement;
    const btn = el.querySelector('[data-tpsound]') as HTMLButtonElement;
    expect(btn.hidden).toBe(false);
    expect((el.querySelector('.tp-sound-hint') as HTMLElement).hidden).toBe(true);
    btn.click();
    expect(peekSound()).toBe(true);
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    document.body.click(); // ailleurs : rien
    expect(peekSound()).toBe(true);
    closePeek();
    togglePeekSound(); // sans aperçu : seulement retenu
    expect(peekSound()).toBe(false);
  });

  it('fondu enchaîné de l’image au titre voisin', async () => {
    const { a, b } = page();
    focus(a);
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    await vi.advanceTimersByTimeAsync(0);
    focus(b);
    vi.advanceTimersByTime(PEEK_SWAP_MS);
    const el = pk.el as HTMLElement;
    expect(el.classList.contains('is-swap')).toBe(true);
    expect(el.querySelector('.tp-old')).not.toBeNull();
    vi.advanceTimersByTime(1000);
    expect(el.classList.contains('is-swap')).toBe(false);
    expect(el.querySelector('.tp-old')).toBeNull();
  });
});

describe('grilles (Ma liste, collections…)', () => {
  function grid() {
    document.body.innerHTML = '<main id="app"><div class="lib-grid" id="g">' +
      '<div tabindex="0" data-tile="movie:1">A</div><div tabindex="0" data-tile="movie:2">B</div><div tabindex="0" data-tile="movie:1">C</div></div></main>';
    const nth = (i: number) => document.querySelectorAll<HTMLElement>('[data-tile]').item(i);
    const a = nth(0), b = nth(1), c = nth(2);
    a.getBoundingClientRect = () => box(600, 300);
    b.getBoundingClientRect = () => box(600, 300);
    c.getBoundingClientRect = () => box(950, 300);
    return { a, b, c, g: document.getElementById('g') as HTMLElement };
  }

  it('scène au-dessus de la ligne de la vignette, suit la ligne, se ferme à la ligne suivante', () => {
    const { a, b, c, g } = grid();
    focus(a);
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    const el = pk.el as HTMLElement;
    expect(el).not.toBeNull();
    expect(el.style.height).toBe(600 - 16 + 'px');
    expect(el.querySelector('.tp-eyebrow')).toBeNull();
    expect(g.classList.contains('tp-row')).toBe(true);
    focus(b); // même ligne : il suit
    expect(pk.el).toBe(el);
    vi.advanceTimersByTime(PEEK_SWAP_MS);
    expect(pk.key).toBe('movie:2');
    focus(c); // ligne du dessous : il s'efface
    expect(pk.el).toBeNull();
    expect(g.classList.contains('tp-row')).toBe(false);
  });

  it('fond net : grande image TMDB par-dessus la petite, révélée une fois chargée et gardée au titre voisin', async () => {
    const small = 'https://image.tmdb.org/t/p/w780/b1.jpg';
    expect(hdUrl(small)).toMatch(/\/t\/p\/(w1280|original)\/b1\.jpg$/);
    document.documentElement.dataset.tvLite = '1'; // box Android TV : jamais l'original
    expect(hdUrl(small)).toMatch(/\/t\/p\/w780\/b1\.jpg$/);
    delete document.documentElement.dataset.tvLite;
    expect(bgImages('')).toBe('');
    expect(bgImages('/local.jpg')).not.toContain('tp-hd'); // pas une image TMDB : une seule
    state.byKey.set('movie:1', { ...state.byKey.get('movie:1'), backdrop: small });
    const { a, b } = page();
    focus(a);
    vi.advanceTimersByTime(PEEK_OPEN_MS);
    await vi.advanceTimersByTimeAsync(0);
    const el = pk.el as HTMLElement;
    const hd = el.querySelector('.tp-bg img.tp-hd') as HTMLImageElement;
    expect(hd.getAttribute('src')).toBe(hdUrl(small));
    expect(hd.classList.contains('is-ready')).toBe(false);
    hd.dispatchEvent(new Event('load'));
    expect(hd.classList.contains('is-ready')).toBe(true);
    onHdLoad(new Event('load')); // cible sans image : ignoré
    focus(b);
    vi.advanceTimersByTime(PEEK_SWAP_MS);
    expect(el.querySelector('.tp-old')).toBe(hd); // la grande image reste dessous pendant le fondu
  });
});
