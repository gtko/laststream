import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

let state: typeof import('../src/ui/state').state;
const animated: Element[] = [];
const detail = () => document.getElementById('detail') as HTMLElement;

function art(img: HTMLImageElement, loaded = true) {
  Object.defineProperty(img, 'complete', { configurable: true, value: loaded });
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: loaded ? 300 : 0 });
  img.getBoundingClientRect = () => ({ left: 10, top: 10, width: 120, height: 180, right: 130, bottom: 190, x: 10, y: 10, toJSON: () => ({}) }) as DOMRect;
  return img;
}

function renderFiche(loaded: boolean) {
  detail().innerHTML = '<div class="f-top"></div><article class="fiche"><div class="f-bg"><img alt=""></div><div class="f-scrim"></div><div class="f-first"></div></article>';
  art(detail().querySelector('.f-bg img') as HTMLImageElement, loaded);
}

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  Element.prototype.animate = function animate(this: Element) { animated.push(this); return {} as Animation; } as typeof Element.prototype.animate;
  ({ state } = await import('../src/ui/state'));
  const { initViewMorph } = await import('../src/ui/viewMorph');
  initViewMorph(() => true);
});

describe('passage de la fiche au lecteur', () => {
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
