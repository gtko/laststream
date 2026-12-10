// Lot 9 de la migration TypeScript de ui/ : bande-annonce d'ambiance de la fiche (repli, son, visibilité), pagination de
// la console, focus gardé après réécriture.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const YT = 'https://www.youtube-nocookie.com';
let observed: Element[] = [];
let ioCb: ((entries: { isIntersecting: boolean }[]) => void) | null = null;

beforeAll(() => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() { /* sans effet */ } disconnect() { /* sans effet */ } };
  (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = class {
    constructor(cb: (entries: { isIntersecting: boolean }[]) => void) { ioCb = cb; }
    observe(el: Element) { observed.push(el); }
    disconnect() { /* sans effet */ }
  };
});

afterEach(() => {
  vi.useRealTimers();
  observed = [];
  ioCb = null;
});

/** Message de l'API IFrame YouTube venu de l'iframe. */
function ytMessage(iframe: HTMLIFrameElement, data: unknown) {
  window.dispatchEvent(new MessageEvent('message', { origin: YT, source: iframe.contentWindow, data: JSON.stringify(data) }));
}

describe('bande-annonce d’ambiance de la fiche', () => {
  it('repli sur la candidate suivante, rechargement, apparition, puis abandon quand plus rien ne marche', async () => {
    vi.useFakeTimers();
    const { heroVideoSetup, heroVideoStop, toggleHeroSound } = await import('../src/ui/heroVideo');
    const detail = document.getElementById('detail') as HTMLElement;
    detail.innerHTML = '<div class="f-first"><div class="f-bg"></div></div><button data-fsound hidden></button>' +
      '<button class="btn-round" data-vid="a"></button>';
    const m = { trailer: 'a', trailerVO: false, trailers: [{ key: 'a', vo: false }, { key: 'b', vo: true }] };
    heroVideoSetup(m);
    expect(observed).toContain(detail.querySelector('.f-first'));
    vi.advanceTimersByTime(60000);
    const iframe = detail.querySelector('.f-video iframe') as HTMLIFrameElement;
    iframe.dispatchEvent(new Event('load'));
    ioCb!([{ isIntersecting: false }]);

    ytMessage(iframe, { event: 'onError', info: 150 });
    expect(m.trailer).toBe('b');
    expect(iframe.src).toContain('/b');
    const vid = detail.querySelector('.btn-round') as HTMLElement;
    expect(vid.dataset.vid).toBe('b');
    expect(vid.dataset.vo).toBe('1');

    const post = vi.spyOn(iframe.contentWindow as Window, 'postMessage');
    iframe.dispatchEvent(new Event('load'));
    const funcs = post.mock.calls.map((c) => JSON.parse(String(c[0])).func).filter(Boolean);
    expect(funcs).toEqual(expect.arrayContaining(['mute', 'playVideo']));

    ytMessage(iframe, { event: 'infoDelivery', info: { playerState: 1 } });
    const sound = detail.querySelector('[data-fsound]') as HTMLElement;
    expect(sound.hidden).toBe(false);
    expect(sound.dataset.vo).toBe('1');
    toggleHeroSound(sound);

    ytMessage(iframe, { event: 'onError', info: 100 });
    expect(detail.querySelector('.f-video')).toBeNull();
    expect(detail.querySelector('[data-vid="b"]')).toBeNull();
    heroVideoStop();
  });
});

describe('console d’administration', () => {
  it('les boutons de pagination donnent la liste et le sens', async () => {
    const { bindPager, pager } = await import('../src/ui/admin/common');
    const root = document.createElement('div');
    root.innerHTML = pager('acc', true, true);
    const onPage = vi.fn();
    bindPager(root, onPage);
    (root.querySelector('[data-adm-page="acc:next"]') as HTMLElement).click();
    expect(onPage).toHaveBeenCalledWith('acc', 'next');
  });
});

describe('réécriture d’un bloc', () => {
  it('le focus revient au lien équivalent du nouveau contenu', async () => {
    const { rewriteKeepingFocus } = await import('../src/ui/util');
    const box = document.createElement('div');
    document.body.appendChild(box);
    box.innerHTML = '<a href="#/x">x</a>';
    (box.querySelector('a') as HTMLElement).focus();
    rewriteKeepingFocus(box, '<p>nouveau</p><a href="#/x">x</a>');
    expect(document.activeElement).toBe(box.querySelector('a'));
    box.remove();
  });
});
