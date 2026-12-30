// @vitest-environment jsdom
/* Rendu 60 i/s sur box Android TV (Chromecast Google TV 4K, Mali-G31 MP2, 2 Go RAM) :
 * plafond d'images TMDB, zéro :has(~) / filter: blur / backdrop-filter / height-transition / width-transition sur TV,
 * pool unique d'iframe YouTube (fiche ON par défaut, accueil Ken Burns par défaut + option), backStack tvPeek,
 * carrousel héros fenêtré (2 slides), teinte GPU sans recalcul :root. */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const readCss = (rel: string) => fs.readFileSync(path.resolve(__dirname, '../src', rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function resetShellDom() {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
}

beforeAll(() => {
  resetShellDom();
});

describe('plafond images TMDB sur data-tv-lite', () => {
  afterEach(() => { delete document.documentElement.dataset.tvLite; });

  it('IMG() : jamais l’original (w1280), et w780 → w500 sous data-tv-lite', async () => {
    const { IMG, tvLiteBlurSrc } = await import('../src/ui/constants');
    expect(IMG('original', '/bg.jpg')).toBe('https://image.tmdb.org/t/p/w1280/bg.jpg');
    expect(IMG('w780', '/land.jpg')).toBe('https://image.tmdb.org/t/p/w780/land.jpg');

    document.documentElement.dataset.tvLite = '1';
    expect(IMG('original', '/bg.jpg')).toBe('https://image.tmdb.org/t/p/w1280/bg.jpg');
    expect(IMG('w780', '/land.jpg')).toBe('https://image.tmdb.org/t/p/w500/land.jpg');
    expect(IMG('w342', '/poster.jpg')).toBe('https://image.tmdb.org/t/p/w342/poster.jpg');
    expect(tvLiteBlurSrc('https://image.tmdb.org/t/p/w780/x.jpg')).toBe('https://image.tmdb.org/t/p/w92/x.jpg');
  });
});

describe('tvPeek : hdSize() jamais original sur TV + backStack + Ken Burns par défaut', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    resetShellDom();
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1080 });
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 });
    Object.defineProperty(screen, 'width', { configurable: true, value: 1920 });
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 4000 });
  });
  afterEach(async () => {
    const { closePeek } = await import('../src/ui/tvPeek');
    const { resetBackStack } = await import('../src/ui/backStack');
    closePeek();
    vi.runAllTimers();
    resetBackStack();
    vi.useRealTimers();
    delete document.documentElement.dataset.device;
    delete document.documentElement.dataset.tvLite;
    localStorage.clear();
  });

  it('hdSize() renvoie w780 sur box Android TV et w1280 sur autre TV, jamais original', async () => {
    const { hdSize } = await import('../src/ui/hdImage');
    document.documentElement.dataset.device = 'tv';
    document.documentElement.dataset.tvLite = '1';
    expect(hdSize()).toBe('w780');
    delete document.documentElement.dataset.tvLite;
    expect(hdSize()).toBe('w1280');
    delete document.documentElement.dataset.device;
    expect(hdSize()).toBe('w1280'); // jamais l'original
  });

  it('enregistre #tv-peek dans backStack et le ferme au retour Android sans réduire l’app', async () => {
    const { hasLayers, handlePopState } = await import('../src/ui/backStack');
    const { pk, showPeek } = await import('../src/ui/tvPeek');
    const { state } = await import('../src/ui/state');
    document.documentElement.dataset.device = 'tv';
    document.documentElement.dataset.tvLite = '1';
    state.byKey.set('movie:99', { key: 'movie:99', name: 'Solaris', type: 'movie', year: '1972', backdrop: 'https://image.tmdb.org/t/p/w500/s.jpg' });
    document.body.innerHTML = '<main id="app"><section class="row-section" id="r1"><h2 class="row-title">Films</h2><div class="row"><div tabindex="0" data-tile="movie:99">S</div></div></section></main>';
    const row = document.getElementById('r1') as HTMLElement;
    const tile = document.querySelector('[data-tile="movie:99"]') as HTMLElement;
    const box = (top: number, height: number) => ({ left: 0, top, width: 200, height, right: 200, bottom: top + height, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    row.getBoundingClientRect = () => box(600, 400);
    tile.getBoundingClientRect = () => box(650, 300);

    expect(hasLayers()).toBe(false);
    expect(showPeek(tile)).toBe(true);
    expect(pk.el).not.toBeNull();
    expect(hasLayers()).toBe(true);

    // Simule le retour Android (popstate vers l'état précédent).
    history.replaceState(null, '', location.href);
    handlePopState();
    expect(pk.el).toBeNull();
    expect(hasLayers()).toBe(false);
  });
});

describe('gardes CSS 60 i/s Mali-G31 MP2 (data-tv-lite & data-device="tv")', () => {
  it('styles.css : aucun :has(~) actif sur TV, .is-shift-l/.is-shift-r en translate3d, contain sur row/card, shimmer GPU', () => {
    const css = readCss('styles/styles.css');
    // Plus aucun :has(~) (recalcul de style de toute la page à chaque pas) : écartement par classes (ui/rowFocus.ts).
    expect(css.split('\n').filter((line) => line.includes(':has(~'))).toEqual([]);
    expect(css).toContain('[data-device="tv"] :is(.row, .f-posters, .wk-track) > .is-shift-l');
    expect(css).toContain('[data-device="tv"] :is(.row, .f-posters, .wk-track) > .is-shift-r');
    expect(css).toContain('translate3d(');
    expect(css).toMatch(/\.card\s*\{[^}]*contain:\s*layout style;/); // jamais paint : il rogne anneau, survol et rangées glissées
    expect(css).toMatch(/\.row-section\s*\{[^}]*contain:\s*layout style;/); // jamais paint : il rogne anneau, survol et rangées glissées
    expect(css).toMatch(/\.row\s*\{[^}]*contain:\s*layout style;/); // jamais paint : il rogne anneau, survol et rangées glissées
    expect(css).not.toContain('background-position: 200%');
  });

  it('motion.css : pas d’ombre 40px au focus TV, backdrop-filter et filter: blur désactivés sous data-tv-lite', () => {
    const css = readCss('styles/motion.css');
    expect(css).toContain('[data-tv-lite] *, [data-tv-lite] ::before, [data-tv-lite] ::after { backdrop-filter: none !important;');
    expect(css).toContain('[data-device="tv"] .card:focus-visible .card-media { outline-offset: 0; box-shadow: none; }');
    expect(css).toContain('[data-tv-lite] .f-panels { background: var(--bg); }');
    expect(css).toContain('filter: none !important;');
    expect(css).not.toContain(':has(:focus-visible)');
  });

  it('tvRail.css : pas de transition width ni box-shadow 100vmax (translate3d + opacity scrim)', () => {
    const css = readCss('styles/tvRail.css');
    expect(css).not.toMatch(/transition:[^;]*\bwidth\b/);
    expect(css).not.toContain('100vmax');
    expect(css).toContain('.tv-rail::before');
    expect(css).toContain('.tv-rail::after');
    expect(css).toContain('translate3d(');
  });

  it('tvPeek.css : pas de transition height ni mask-image, Ken Burns GPU sous data-tv-lite', () => {
    const css = readCss('styles/tvPeek.css');
    expect(css).not.toMatch(/transition:[^;]*\bheight\b/);
    expect(css).not.toContain('mask-image');
    expect(css).toContain('@keyframes tp-ken-burns');
    expect(css).toContain('[data-tv-lite] .tp-logo { filter: none; }');
  });

  it('tint.css, collections.css, app.css, tvHub.css, player.css : overrides Mali-G31 et content-visibility lecteur', () => {
    const tint = readCss('styles/tint.css');
    expect(tint).toContain('html[data-tv-lite] { transition: none; }');
    expect(tint).toContain('.ls-tint-layer');

    const col = readCss('styles/collections.css');
    expect(col).toContain('[data-tv-lite] .ct { box-shadow: none;');
    expect(col).toContain('[data-tv-lite] .gt-bg { filter: none;');

    const appCss = readCss('styles/app.css');
    expect(appCss).toContain('[data-tv-lite] .tonight-card .card-media > img.tn-blur { filter: none;');

    const tvHub = readCss('ui/tvHub.css');
    expect(tvHub).toContain('[data-tv-lite] .tvh-blur { filter: none;');
    expect(tvHub).toContain('[data-tv-lite] .tvh-replay .card-media.is-poster > img.tn-blur { filter: none;');

    const player = readCss('styles/player.css');
    expect(player).toContain('content-visibility: hidden !important;');
    expect(player).toContain('.lp:not(.is-ui) .lp-top, .lp:not(.is-ui) .lp-bottom { opacity: 0; visibility: hidden;');
  });
});

describe('pool unique d’iframe YouTube réutilisable + politique A3', () => {
  beforeEach(() => {
    localStorage.clear();
    resetShellDom();
    document.body.insertAdjacentHTML('beforeend', '<div id="host"></div>');
    document.documentElement.dataset.device = 'tv';
    document.documentElement.dataset.tvLite = '1';
  });
  afterEach(async () => {
    const { destroyYoutubePool } = await import('../src/ui/preview');
    destroyYoutubePool();
    delete document.documentElement.dataset.device;
    delete document.documentElement.dataset.tvLite;
    localStorage.clear();
  });

  it('réutilise la même iframe via loadVideoById (vq=medium), pause au D-pad et détruit sur ls-player-starting / ls-trim-memory', async () => {
    const { acquireYoutubeIframe, ambientSrc, destroyYoutubePool, getYoutubePoolIframe } = await import('../src/ui/preview');
    expect(ambientSrc('vid1')).toContain('vq=medium');

    const host = document.getElementById('host') as HTMLElement;
    const posted: Array<{ func?: string; args?: unknown[] }> = [];
    const fr1 = acquireYoutubeIframe(host, 'vid1', { src: ambientSrc('vid1'), title: 'T1' });
    Object.defineProperty(fr1, 'contentWindow', {
      configurable: true,
      value: { postMessage: (msg: string) => { posted.push(JSON.parse(msg)); } },
    });
    fr1.dispatchEvent(new Event('load'));
    expect(getYoutubePoolIframe()).toBe(fr1);

    // Seconde vidéo dans le même hôte : même iframe réutilisée + loadVideoById.
    const fr2 = acquireYoutubeIframe(host, 'vid2', { src: ambientSrc('vid2'), title: 'T2', start: 20, end: 50 });
    expect(fr2).toBe(fr1);
    expect(posted.some((m) => m.func === 'loadVideoById')).toBe(true);

    // Flèche D-pad : pause immédiate.
    posted.length = 0;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(posted.some((m) => m.func === 'pauseVideo')).toBe(true);

    // Lancement lecteur : destruction immédiate de l'iframe.
    window.dispatchEvent(new CustomEvent('ls-player-starting'));
    expect(getYoutubePoolIframe()).toBeNull();
    expect(host.querySelector('iframe')).toBeNull();

    // Pression mémoire LMK : destruction immédiate.
    const fr3 = acquireYoutubeIframe(host, 'vid3', { src: ambientSrc('vid3'), title: 'T3' });
    expect(getYoutubePoolIframe()).toBe(fr3);
    window.dispatchEvent(new CustomEvent('ls-trim-memory', { detail: { level: 15 } }));
    expect(getYoutubePoolIframe()).toBeNull();
    destroyYoutubePool();
  });

  it('politique A3 : fiche ON par défaut, accueil Ken Burns par défaut (activable via setPeekVideoOn)', async () => {
    const { ambientOn } = await import('../src/ui/constants');
    const { peekVideoOn, setPeekVideoOn } = await import('../src/ui/device');
    expect(ambientOn()).toBe(true);
    expect(peekVideoOn()).toBe(false);
    setPeekVideoOn(true);
    expect(peekVideoOn()).toBe(true);
  });
});

describe('carrousel héros fenêtré (2 slides) + teinte GPU sur data-tv-lite', () => {
  beforeEach(() => {
    resetShellDom();
    document.documentElement.dataset.device = 'tv';
    document.documentElement.dataset.tvLite = '1';
  });
  afterEach(async () => {
    const { stopHero } = await import('../src/ui/hero');
    stopHero();
    delete document.documentElement.dataset.device;
    delete document.documentElement.dataset.tvLite;
  });

  it('ne monte que 2 .hero-slide au lieu de 8 sur data-tv-lite tout en gardant les 8 pastilles', async () => {
    const { heroCarousel, initHero, go } = await import('../src/ui/hero');
    const items = Array.from({ length: 8 }, (_, i) => ({
      key: 'movie:' + (i + 1),
      id: i + 1,
      type: 'movie',
      name: 'Film ' + (i + 1),
      backdropPath: '/b' + (i + 1) + '.jpg',
      backdrop: 'https://image.tmdb.org/t/p/w500/b' + (i + 1) + '.jpg',
      overview: 'Synopsis',
    }));
    const app = document.getElementById('app') as HTMLElement;
    app.innerHTML = heroCarousel(items);
    initHero(items);
    expect(app.querySelectorAll('.hero-slide').length).toBe(2);
    expect(app.querySelectorAll('.hero-dot').length).toBe(8);

    go(4, true);
    expect(app.querySelectorAll('.hero-slide').length).toBe(2);
    expect(app.querySelector('.hero-slide.is-current')?.getAttribute('data-slide-key')).toBe('movie:5');
  });

  it('tint GPU : alterne 2 calques .ls-tint-layer en opacité sans modifier --bg sur :root', async () => {
    const { applyLiteTint } = await import('../src/ui/tint');
    applyLiteTint('movie:10');
    const layers = document.querySelectorAll('.ls-tint-layer');
    expect(layers.length).toBe(2);
    expect(document.documentElement.style.getPropertyValue('--bg')).toBe('');
    const activeFirst = Array.from(layers).filter((l) => l.classList.contains('is-on'));
    expect(activeFirst.length).toBe(1);
    applyLiteTint('movie:20');
    const activeSecond = Array.from(layers).filter((l) => l.classList.contains('is-on'));
    expect(activeSecond.length).toBe(1);
    expect(activeSecond[0]).not.toBe(activeFirst[0]);
  });
});
