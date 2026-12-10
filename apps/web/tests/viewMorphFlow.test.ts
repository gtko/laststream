// Transitions partagées (ui/viewMorph) : affiche → fiche et retour par l'API View Transitions (simulée : jsdom ne l'a pas),
// changement d'écran direct sans affiche cliquée, et fiche → lecteur (fond assombri, texte du chargement en fondu).
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

let state: typeof import('../src/ui/state.js').state;
let nav: (route: () => void) => void;
const animated: Element[] = [];
const transitions: Promise<unknown>[] = [];
const detail = () => document.getElementById('detail') as HTMLElement;

function art(img: HTMLImageElement, loaded = true) {
  Object.defineProperty(img, 'complete', { configurable: true, value: loaded });
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: loaded ? 300 : 0 });
  img.getBoundingClientRect = () => ({ left: 10, top: 10, width: 120, height: 180, right: 130, bottom: 190, x: 10, y: 10, toJSON: () => ({}) }) as DOMRect;
  return img;
}

function tile() {
  const t = document.createElement('a');
  t.dataset.open = 'movie:1';
  t.innerHTML = '<div class="card-media"><img alt=""></div>';
  art(t.querySelector('img') as HTMLImageElement);
  document.body.append(t);
  return t;
}

/** Fiche affichée par la route : fond (image pas encore chargée), voile, texte et barre du haut. */
function renderFiche(loaded: boolean) {
  detail().innerHTML = '<div class="f-top"></div><article class="fiche"><div class="f-bg"><img alt=""></div><div class="f-scrim"></div><div class="f-first"></div></article>';
  art(detail().querySelector('.f-bg img') as HTMLImageElement, loaded);
}

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  Object.assign(document, {
    startViewTransition: (cb: () => Promise<void>) => {
      const done = cb();
      transitions.push(done);
      return { finished: done, ready: Promise.reject(new Error('sautée')), updateCallbackDone: done };
    },
  });
  Element.prototype.animate = function animate(this: Element) { animated.push(this); return {} as Animation; } as typeof Element.prototype.animate;
  ({ state } = await import('../src/ui/state.js'));
  const { initViewMorph } = await import('../src/ui/viewMorph');
  const { motionHooks } = await import('../src/ui/motionHooks');
  initViewMorph(() => true);
  nav = motionHooks.nav;
});

describe('transitions partagées', () => {
  it('affiche cliquée → fiche : l’image devient le fond, puis tout est remis en place', async () => {
    const t = tile();
    (t.querySelector('img') as HTMLElement).click();
    location.hash = '#/movie/1';
    state.inDetail = false;
    const route = vi.fn(() => renderFiche(false));
    nav(route);
    expect(document.documentElement.classList.contains('is-morphing')).toBe(true);
    const bg = detail();
    await transitions.at(-1);
    expect(route).toHaveBeenCalledOnce();
    await new Promise((r) => setTimeout(r, 0));
    expect(document.documentElement.classList.contains('is-morphing')).toBe(false);
    expect((bg.querySelector('.f-bg') as HTMLElement).style.viewTransitionName).toBe('');
    t.remove();
  });

  it('fiche → accueil : le fond rapetisse vers l’affiche d’origine', async () => {
    const t = tile();
    renderFiche(true);
    state.inDetail = true;
    state.kind = 'fiche';
    (state as { lastFocus: unknown }).lastFocus = t;
    location.hash = '#/';
    const route = vi.fn(() => { detail().innerHTML = ''; });
    const n = transitions.length;
    nav(route);
    await transitions.at(-1);
    expect(transitions.length).toBe(n + 1);
    expect(route).toHaveBeenCalledOnce();
    await new Promise((r) => setTimeout(r, 0));
    expect(document.documentElement.classList.contains('is-morphing')).toBe(false);
    t.remove();
    state.inDetail = false;
    state.kind = '';
  });

  it('sans affiche cliquée : changement d’écran direct', () => {
    location.hash = '#/settings';
    const route = vi.fn();
    const n = transitions.length;
    nav(route);
    expect(route).toHaveBeenCalledOnce();
    expect(transitions.length).toBe(n);
  });

  it('fiche → lecteur : fond du chargement assombri et texte en fondu', async () => {
    renderFiche(true);
    state.inDetail = true;
    state.kind = 'fiche';
    const lp = document.createElement('div');
    lp.id = 'lsplayer';
    lp.innerHTML = '<div class="lp-loading"><div class="lp-load-bg"></div><div class="lp-load-in"></div></div>';
    document.body.append(lp);
    await new Promise((r) => setTimeout(r, 0));
    lp.classList.add('is-entering');
    await new Promise((r) => setTimeout(r, 0));
    expect(animated).toContain(lp.querySelector('.lp-load-bg'));
    expect(animated).toContain(lp.querySelector('.lp-load-in'));
    lp.classList.remove('is-entering');
    await new Promise((r) => setTimeout(r, 0));
    expect(lp.dataset.mEnter).toBeUndefined();
    state.inDetail = false;
  });
});
