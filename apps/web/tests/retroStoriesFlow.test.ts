// Rétrospective (#/retro) : page de synthèse, écrans « stories » (clavier, clics, appui long, onglet masqué), récap mensuel,
// année vide, panne de l'historique, image à partager (canevas simulé) et carte de l'accueil.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ fail: false, toasts: [] as string[] }));

const iso = (mo: number, d: number, hh = 21) => new Date(2026, mo - 1, d, hh).toISOString();
const PLAYS = [
  ...[1, 2, 3, 4].map((id) => ({ type: 'movie', tmdbId: id, season: 0, episode: 0, watchedSec: 6000, durationSec: 6000, finished: true, at: iso(id + 1, 10 + id) })),
  ...[1, 2, 3, 4, 5, 6].map((e) => ({ type: 'tv', tmdbId: 50, season: 1, episode: e, watchedSec: 2700, durationSec: 2700, finished: true, at: iso(11, 3, 20 + (e % 3)) })),
  ...[1, 2].map((e) => ({ type: 'tv', tmdbId: 51, season: 2, episode: e, watchedSec: 2700, durationSec: 2700, finished: true, at: iso(11, 8) })),
];

vi.mock('../src/data/userApi', async (orig) => ({
  ...(await orig<typeof import('../src/data/userApi')>()),
  getYearPlays: vi.fn(async (_pid: string, year: number) => {
    if (h.fail) throw new Error('hors ligne');
    return { items: year === 2026 ? PLAYS : [] };
  }),
}));
vi.mock('../src/data/lt', async (orig) => ({
  ...(await orig<typeof import('../src/data/lt')>()),
  tmdb: vi.fn(async (p: string) => {
    const id = Number(p.split('/')[1]);
    const tv = p.startsWith('tv/');
    return {
      id, [tv ? 'name' : 'title']: (tv ? 'Série ' : 'Film ') + id, poster_path: '/p' + id + '.jpg', runtime: 100, episode_run_time: [45],
      genres: [{ id: 18, name: 'Drame' }, { id: 35, name: 'Comédie' }],
      credits: { cast: [{ id: 900 + (id % 2), name: 'Actrice ' + (id % 2) }], crew: [{ id: 800, name: 'Réalisatrice', job: 'Director' }] },
    };
  }),
}));
vi.mock('../src/data/userStore', async (orig) => {
  const m = await orig<typeof import('../src/data/userStore')>();
  const store = new Proxy(m.userStore, { get: (t, k) => (k === 'currentProfile' ? () => ({ id: 'p1', name: 'Paul' }) : Reflect.get(t, k)) });
  return { ...m, userStore: store };
});
vi.mock('../src/ui/dom', async (orig) => ({ ...(await orig<typeof import('../src/ui/dom')>()), toast: (t: string) => { h.toasts.push(t); } }));

/** Contexte 2D factice : toute méthode existe ; measureText donne une largeur. */
function fakeCtx(): CanvasRenderingContext2D {
  const grad = { addColorStop: () => undefined };
  const store: Record<string | symbol, unknown> = { letterSpacing: '0px' };
  return new Proxy(store, {
    get: (t, k) => (k in t ? t[k] : k === 'measureText' ? (s: string) => ({ width: s.length * 20 }) : () => grad),
    set: (t, k, v) => { t[k] = v; return true; },
    has: (t, k) => k in t,
  }) as unknown as CanvasRenderingContext2D;
}
class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 300;
  naturalHeight = 450;
  crossOrigin = '';
  decoding = '';
  set src(_v: string) { setTimeout(() => this.onload?.(), 0); }
}

let mod: typeof import('../src/ui/retro');
let state: { kind: string };
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const stories = () => document.querySelector<HTMLElement>('.retro-stories');
const key = (k: string, target: EventTarget = document) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const current = () => Number(stories()!.querySelector<HTMLElement>('.rs-slide.is-on')!.dataset.i);

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  (document.getElementById('detail') as HTMLElement).hidden = false;
  vi.stubGlobal('Image', FakeImage);
  HTMLCanvasElement.prototype.getContext = (() => fakeCtx()) as unknown as HTMLCanvasElement['getContext'];
  HTMLCanvasElement.prototype.toBlob = function (cb: BlobCallback) { cb(new Blob(['png'], { type: 'image/png' })); };
  URL.createObjectURL = () => 'blob:retro';
  URL.revokeObjectURL = () => undefined;
  mod = await import('../src/ui/retro');
  ({ state } = await import('../src/ui/state.js') as unknown as { state: { kind: string } });
});

afterEach(() => { mod.teardownRetro(); h.fail = false; h.toasts = []; });

describe('rétrospective : écrans et page', () => {
  it('année 2026 : page de synthèse et écrans pilotés au clavier, à la souris et à l’appui long', async () => {
    await mod.showRetro(2026);
    expect(document.querySelector('.retro-card')?.textContent).toContain('2026');
    expect(stories()).not.toBeNull();
    expect(current()).toBe(0);
    key('ArrowRight');
    expect(current()).toBe(1);
    key('ArrowLeft');
    expect(current()).toBe(0);
    // Espace : pause puis reprise.
    key(' ');
    key(' ');
    stories()!.querySelector<HTMLElement>('[data-rs-next]')!.click();
    expect(current()).toBe(1);
    stories()!.querySelector<HTMLElement>('[data-rs-prev]')!.click();
    expect(current()).toBe(0);
    // Appui long : pause, puis le relâchement reprend et le clic qui suit est ignoré.
    const stage = stories()!.querySelector<HTMLElement>('.rs-stage')!;
    stage.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await settle(300);
    stage.dispatchEvent(new Event('pointerup', { bubbles: true }));
    stage.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 900 }));
    expect(current()).toBe(0);
    stage.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 900 }));
    expect(current()).toBe(1);
    // Onglet masqué puis visible.
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
    // Tous les écrans : le dernier propose le partage.
    const count = stories()!.querySelectorAll('.rs-progress > span').length;
    while (current() < count - 1) key('ArrowRight');
    expect(stories()?.textContent ?? '').toContain('Partager l’image');
    key('Escape');
    expect(stories()).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('[data-retro-play]'));
    // Revoir puis fermer par le bouton.
    document.querySelector<HTMLElement>('[data-retro-play]')!.click();
    stories()!.querySelector<HTMLElement>('[data-rs-close]')!.click();
    expect(stories()).toBeNull();
  });

  it('partage : image dessinée sur le canevas puis téléchargée', async () => {
    await mod.showRetro(2026);
    key('Escape');
    document.querySelector<HTMLElement>('[data-retro-share]')!.click();
    await vi.waitFor(() => expect(h.toasts).toContain('Image enregistrée : laststream-2026.png'));
  });

  it('récap de novembre : titre du mois ; carte de l’accueil', async () => {
    await mod.showRetro(2026, 11);
    expect(document.querySelector('.retro-title')?.textContent).toBe('Ton mois de novembre 2026');
    expect(stories()!.textContent).toContain('Novembre');
    const r = await mod.computeFor(2026, 11);
    expect(mod.recapTitle(r)).toBe('Ton récap de novembre est prêt');
    expect(mod.recapLine(r)).toMatch(/^\d+ (h|min) · /);
    expect(mod.recapCardHTML(r, '2026-11', true)).toContain('data-recap-notify');
  });

  it('année vide, puis historique illisible avec « Réessayer »', async () => {
    await mod.showRetro(2025);
    expect(document.querySelector('.retro-empty')?.textContent).toContain('Rien à rembobiner pour 2025');
    h.fail = true;
    await mod.showRetro(2026);
    expect(document.querySelector('.retro-empty')?.textContent).toContain('Rétrospective indisponible');
    h.fail = false;
    document.querySelector<HTMLElement>('[data-retro-retry]')!.click();
    await vi.waitFor(() => expect(document.querySelector('.retro-card')).not.toBeNull());
    expect(state.kind).toBe('retro');
  });
});
