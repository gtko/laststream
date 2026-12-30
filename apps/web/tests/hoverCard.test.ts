// Ordinateur : la grande carte au survol (maquette « A · Grande carte ») : taille, contenu, son sur place, avancement.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ detail: {} as Record<string, unknown>, ambient: true, posted: [] as string[], playing: null as null | (() => void) }));
vi.mock('../src/player/playerState', async (orig) => ({ ...(await orig<Record<string, unknown>>()), trailersAllowed: () => true }));
vi.mock('../src/ui/catalog', async (orig) => ({ ...(await orig<Record<string, unknown>>()), getDetail: () => Promise.resolve(h.detail) }));
vi.mock('../src/ui/constants', async (orig) => ({ ...(await orig<Record<string, unknown>>()), REDUCE: false, STILL: false, ambientOn: () => h.ambient }));
vi.mock('../src/ui/preview', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  whenPlaying: (_f: unknown, cb: () => void) => { h.playing = cb; return () => {}; },
  setPreviewSound: (_f: unknown, on: boolean) => { h.posted.push(on ? 'unMute' : 'mute'); },
}));

let H: typeof import('../src/ui/hover');
let state: any;
let YT: string;

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  window.matchMedia = ((q: string) => ({ matches: q.includes('hover'), media: q, addEventListener() {}, removeEventListener() {} })) as any;
  H = await import('../src/ui/hover');
  ({ state } = await import('../src/ui/state'));
  YT = (await import('../src/ui/constants')).YT_ORIGIN;
});
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.removeItem('laststream.peek.sound');
  h.detail = { trailer: 'abc', overview: 'Résumé du détail' };
  h.ambient = true;
  h.posted = [];
  h.playing = null;
});
afterEach(() => { H.closeHover(); vi.useRealTimers(); });

const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>('#hovercard ' + s) as T;
function tile(key: string) {
  document.body.insertAdjacentHTML('beforeend', '<div class="card" data-tile="' + key + '">x</div>');
  state.byKey.set(key, { key, name: 'Titre ' + key, type: 'movie', backdrop: 'https://image.tmdb.org/t/p/w780/b.jpg' });
  return document.body.lastElementChild as HTMLElement;
}
async function open(key = 'movie:1') {
  const t = tile(key);
  H.openHover(t);
  await vi.advanceTimersByTimeAsync(0);
  return t;
}
function over(el: Element) {
  const e = new MouseEvent('pointerover', { bubbles: true });
  Object.defineProperty(e, 'pointerType', { value: 'mouse' });
  el.dispatchEvent(e);
}

describe('taille et avancement', () => {
  it('40 % de la fenêtre, bornée, et toujours tenue dans la hauteur et la largeur', () => {
    expect(H.cardWidth(1920, 1050)).toBe(768);
    expect(H.cardWidth(3840, 2160)).toBe(1120);
    expect(H.cardWidth(1100, 800)).toBe(480);
    expect(H.cardWidth(1920, 400)).toBe(356);
    expect(H.cardWidth(400, 900)).toBe(376);
  });
  it('avancement de l’extrait de 20 à 50 s ; bande-annonce courte : sur sa durée', () => {
    expect(H.clipProgress(20, 120)).toBe(0);
    expect(H.clipProgress(35, 120)).toBe(0.5);
    expect(H.clipProgress(60, 120)).toBe(1);
    expect(H.clipProgress(6, 12)).toBe(0.5);
    expect(H.clipProgress(-1, 0)).toBe(0);
  });
});

describe('grande carte', () => {
  it('Lecture en toutes lettres, résumé complété par le détail, extrait de 20 à 50 s', async () => {
    await open();
    expect($('.hc-play').textContent).toBe('Lecture');
    expect($('.hc-ov').hidden).toBe(false);
    expect($('.hc-ov').textContent).toBe('Résumé du détail');
    expect($<HTMLIFrameElement>('iframe').src).toContain('start=20&end=50');
  });

  it('bouton son : coupe et remet sur place, choix gardé, jamais avant l’image', async () => {
    const t = await open();
    const clicked = vi.fn();
    t.addEventListener('click', clicked);
    const btn = $('[data-hcsound]');
    $('iframe').dispatchEvent(new Event('load'));
    expect(btn.hidden).toBe(false);
    btn.click(); // vidéo encore cachée : seulement retenu
    expect(h.posted).toEqual([]);
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    h.playing?.();
    expect(h.posted).toEqual(['unMute']);
    btn.click();
    expect(h.posted).toEqual(['unMute', 'mute']);
    expect(localStorage.getItem('laststream.peek.sound')).toBe('0');
    expect(clicked).not.toHaveBeenCalled();
    expect($('.hc-play')).not.toBeNull(); // la carte reste ouverte
  });

  it('aperçus vidéo désactivés : pas de vidéo, le bouton ouvre la bande-annonce', async () => {
    h.ambient = false;
    await open();
    expect($('iframe')).toBeNull();
    expect($('[data-hcsound]').dataset.vid).toBe('abc');
    $('[data-hcsound]').click();
    expect(localStorage.getItem('laststream.peek.sound')).toBeNull();
  });

  it('la barre suit la position envoyée par YouTube, sans playerState', async () => {
    await open();
    const fr = $<HTMLIFrameElement>('iframe');
    fr.dispatchEvent(new Event('load'));
    const send = (data: unknown, origin = YT) => window.dispatchEvent(new MessageEvent('message', { origin, source: fr.contentWindow, data }));
    send(JSON.stringify({ info: { currentTime: 40 } }), 'https://ailleurs.example');
    send('pas du json');
    send(JSON.stringify({ event: 'onReady' }));
    expect($('.hc-bar').hidden).toBe(true);
    send(JSON.stringify({ info: { currentTime: 35, duration: 120 } }));
    expect($('.hc-bar').hidden).toBe(false);
    expect($('.hc-bar i').style.transform).toBe('scaleX(0.5)');
  });

  it('carte ouverte, autre affiche : la suivante s’ouvre après un court arrêt', async () => {
    await open('movie:1');
    const b = tile('movie:2');
    over(b);
    expect(document.getElementById('hovercard')).toBeNull();
    await vi.advanceTimersByTimeAsync(H.HOVER_SWAP_MS);
    expect($('.hc-name').textContent).toBe('Titre movie:2');
  });
});
