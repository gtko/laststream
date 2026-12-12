// Menus contextuels : « Télécharger » n'est plus caché (ODY-238), astuce unique au premier usage.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ avail: { ok: true } as { ok: boolean }, kid: false }));

vi.mock('../src/downloads/service', () => ({
  downloadDestination: () => 'app',
  platformAvailability: () => h.avail,
  downloadIdFor: (t: { key: string }) => t.key,
  getDownloads: vi.fn(() => Promise.resolve(null)),
  listSourceChoices: vi.fn(() => Promise.resolve([])),
  recommendedChoice: () => null,
  requestDownload: vi.fn(),
  subscribeDownloads: vi.fn(() => () => undefined),
  listDownloads: () => [],
  getSpace: vi.fn(() => Promise.resolve({ used: 0, limit: null, ratio: 0, warn: false, full: false })),
}));
vi.mock('../src/data/auth', async (orig) => ({ ...(await orig<typeof import('../src/data/auth')>()), isKidProfile: () => h.kid }));

let ctx: typeof import('../src/ui/ctxmenu.js');
let stateMod: typeof import('../src/ui/state.js');

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  window.scrollTo = () => undefined;
  ctx = await import('../src/ui/ctxmenu.js');
  stateMod = await import('../src/ui/state.js');
  (stateMod.state as any).byKey.set('movie:5', { key: 'movie:5', id: 5, name: 'Alien', type: 'movie' });
  (stateMod.state as any).byKey.set('tv:9', { key: 'tv:9', id: 9, name: 'Nuits', type: 'tv' });
});

beforeEach(() => { h.avail = { ok: true }; h.kid = false; localStorage.clear(); });
afterEach(() => ctx.closeCtx(false));

const ids = (t: object) => ctx.ctxItems(t as never).map((i: { id: string }) => i.id);
const movieT = { kind: 'title', key: 'movie:5', el: document.body };
const epT = { kind: 'episode', model: { key: 'tv:9', id: 9, name: 'Nuits' }, season: 1, episode: 2, el: document.body };

describe('« Télécharger » dans les menus', () => {
  it('film et épisode : l’entrée est visible', () => {
    expect(ids(movieT)).toContain('download');
    expect(ids(epT)).toContain('download');
  });
  it('absente sur un profil enfant, sur un appareil incompatible et pour une série entière', () => {
    h.kid = true;
    expect(ids(movieT)).not.toContain('download');
    h.kid = false;
    h.avail = { ok: false };
    expect(ids(epT)).not.toContain('download');
    h.avail = { ok: true };
    expect(ids({ kind: 'title', key: 'tv:9', el: document.body })).not.toContain('download');
  });
});

describe('épisode au résumé flouté', () => {
  it('« Révéler » dans le menu (en TV, le bouton de la carte est masqué) et appuie sur ce bouton', () => {
    const li = document.createElement('li');
    li.innerHTML = '<button data-reveal="tv:9:1:2">Révéler</button>';
    const click = vi.fn();
    li.firstElementChild!.addEventListener('click', click);
    const t = { ...epT, el: li };
    expect(ids(t)).toContain('reveal');
    ctx.ctxItems(t as never).find((i: { id: string }) => i.id === 'reveal')!.run();
    expect(click).toHaveBeenCalledTimes(1);
    expect(ids(epT)).not.toContain('reveal');
  });
  it('mode TV : pas de « Copier le lien » ni d’astuce souris ; nom en tête, « Retour pour fermer » au pied', () => {
    expect(ids(epT)).toContain('copy');
    document.documentElement.dataset.device = 'tv';
    try {
      expect(ids(epT)).not.toContain('copy');
      ctx.openCtx(epT as never, 10, 10);
      expect(document.querySelector('.ctxmenu .ctx-hint:not(.ctx-tvfoot)')).toBeNull();
      expect(document.querySelector('.ctxmenu .ctx-tvfoot')?.textContent).toContain('Retour pour fermer');
      expect(document.querySelector('.ctxmenu .ctx-tvhead')).not.toBeNull();
    } finally { delete document.documentElement.dataset.device; }
  });
});

describe('OK maintenu en TV : menu à côté de l’élément', () => {
  it('à droite s’il y a la place, sinon à gauche ; haut aligné', () => {
    const r = (left: number, right: number) => ({ left, right, top: 120, bottom: 345, width: right - left, height: 225, x: left, y: 120, toJSON: () => ({}) }) as DOMRect;
    ctx.openCtx(epT as never, 0, 0, r(100, 250));
    const m = document.querySelector('.ctxmenu') as HTMLElement;
    expect(m.style.left).toBe('268px');
    expect(m.style.top).toBe('120px');
    ctx.closeCtx(false);
    ctx.openCtx(epT as never, 0, 0, r(900, window.innerWidth));
    expect((document.querySelector('.ctxmenu') as HTMLElement).style.left).toBe('882px');
    ctx.closeCtx(false);
  });
});

describe('astuce du premier usage', () => {
  it('affichée une seule fois', () => {
    ctx.openCtx(movieT as never, 10, 10);
    expect(document.querySelector('.ctxmenu .ctx-hint')).not.toBeNull();
    ctx.closeCtx(false);
    ctx.openCtx(movieT as never, 10, 10);
    expect(document.querySelector('.ctxmenu .ctx-hint')).toBeNull();
  });
});
