// Page « Scènes cultes » (#/scenes, LAST-1728) : carrousel des 10 du jour, humeurs, rangées, fenêtre d'une scène et
// lecture depuis les sources (début, fin de la scène, message de fin). Réseau simulé ; la lecture est interceptée.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { SCENES } from '../src/data/scenesCatalog';

const played: Array<{ request: Record<string, unknown>; opts: Record<string, unknown> }> = [];
const QUOTE_AT = 600;
const idOf = (imdb: string) => Number(imdb.slice(2));

function mockFetch(url: string): Response {
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
  const u = new URL(url);
  if (u.pathname === '/config/schema') return json({ properties: {} });
  if (u.pathname === '/config/decode') return json({ services: {}, languages: { preferred: ['fr'], acceptVostfr: true }, sources: [] });
  const find = /\/lt\/tmdb\/find\/(tt\d+)$/.exec(u.pathname);
  if (find) {
    const s = SCENES.find((x) => x.imdb === find[1]);
    return json({ movie_results: s ? [{ id: idOf(s.imdb), title: 'Film ' + s.id, release_date: s.year + '-05-01', backdrop_path: '/b' + s.id + '.jpg', poster_path: '/p.jpg', overview: '' }] : [] });
  }
  if (/\/lt\/tmdb\/movie\/\d+\/videos$/.test(u.pathname)) return json({ results: [{ site: 'YouTube', type: 'Clip', key: 'abcdefghijk', official: true }] });
  if (u.pathname.endsWith('/lt/quote')) return json({});
  if (u.pathname.includes('/lt/tmdb/')) return json({ results: [] });
  return json({ error: 'not_found' }, 404);
}

const settle = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const $ = (sel: string) => document.querySelector('#detail ' + sel) as HTMLElement | null;
const $$ = (sel: string) => Array.from(document.querySelectorAll('#detail ' + sel)) as HTMLElement[];

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  localStorage.setItem('laststream.lastaddon', JSON.stringify({ base: 'http://localhost:7000', config: 'CFG' }));
  vi.stubGlobal('fetch', vi.fn(async (input: string | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = init?.method ?? (typeof input === 'string' ? 'GET' : input.method);
    if (method === 'POST' && url.endsWith('/lt/quote')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { candidates?: Array<{ id: number }> };
      return new Response(JSON.stringify({ item: { id: body.candidates?.[0]?.id }, at: QUOTE_AT }), { status: 200 });
    }
    return mockFetch(url);
  }));
  window.scrollTo = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
  location.hash = '#/settings';
  await import('../src/main.js');
  await settle(900);
  location.hash = '#/scenes';
  await vi.waitFor(() => expect($('.sc-kick')).not.toBeNull(), { timeout: 10000 });
  // La lecture est interceptée : le lecteur n'est pas lancé dans jsdom.
  const page = await import('../src/ui/scenes');
  page.sceneDeps.play = async (request, _opener, opts) => { played.push({ request: request as unknown as Record<string, unknown>, opts }); };
  // Lecture dans la fenêtre en attente par défaut (sans sources dans jsdom, un échec ouvrirait le lecteur complet).
  page.sceneDeps.preview = () => ({ stop: () => undefined, position: () => null, video: () => null });
}, 30000);

describe('page Scènes cultes', () => {
  it('carrousel des 10 scènes du jour, sans révélation, et rangées par humeur remplies', async () => {
    expect($('.sc-kick')?.textContent).toBe('Scènes cultes · Scène du jour 1 sur 10');
    expect($$('.sc-th')).toHaveLength(10);
    expect($('.sc-quote')?.textContent).toMatch(/^« .+ »$/);
    await vi.waitFor(() => expect($$('#sc-tr-rire .sc-card').length).toBeGreaterThan(2));
    expect($$('.sc-row')).toHaveLength(6);
    const spoilerIds = new Set(SCENES.filter((s) => s.spoiler).map((s) => s.id));
    const slideId = $('.sc-slide-in [data-scopen]')?.dataset.scopen ?? '';
    expect(spoilerIds.has(slideId)).toBe(false);
  });

  it('flèches et pause : scène suivante, précédente, défilement arrêté', () => {
    $('[data-scnav="1"]')?.click();
    expect($('.sc-kick')?.textContent).toBe('Scènes cultes · Scène du jour 2 sur 10');
    $('[data-scnav="-1"]')?.click();
    $('[data-scnav="-1"]')?.click();
    expect($('.sc-kick')?.textContent).toBe('Scènes cultes · Scène du jour 10 sur 10');
    $('[data-scpause]')?.click();
    expect($('[data-scpause]')?.getAttribute('aria-pressed')).toBe('true');
    $('[data-scslide="0"]')?.click();
    expect($('.sc-kick')?.textContent).toBe('Scènes cultes · Scène du jour 1 sur 10');
  });

  it('une révélation est floutée tant que le film n’a pas été vu', async () => {
    await vi.waitFor(() => expect($$('.sc-card.is-spoil').length).toBeGreaterThan(0));
    const card = $('.sc-card.is-spoil');
    expect(card?.getAttribute('aria-label')).toMatch(/^Révélation, /);
  });

  it('humeur choisie : une seule rangée, en grille', async () => {
    $('[data-scmood="rire"]')?.click();
    await vi.waitFor(() => expect($$('.sc-row')).toHaveLength(1));
    expect($('.sc-row')?.classList.contains('is-grid')).toBe(true);
    await vi.waitFor(() => expect($$('#sc-tr-rire .sc-card').length).toBeGreaterThan(2));
    $('[data-scmood=""]')?.click();
    await vi.waitFor(() => expect($$('.sc-row')).toHaveLength(6));
  });

  it('fenêtre d’une scène : moment retrouvé, extrait officiel, Échap ferme', async () => {
    await vi.waitFor(() => expect($('#sc-tr-rire .sc-card')).not.toBeNull());
    const card = $('#sc-tr-rire .sc-card') as HTMLElement;
    card.click();
    expect($('#sc-ov')?.hidden).toBe(false);
    await vi.waitFor(() => expect($('#sc-ov-status')?.textContent).toBe('Réplique retrouvée à 0 h 10.'));
    expect(($('[data-scplay="scene"]') as HTMLButtonElement).disabled).toBe(false);
    await vi.waitFor(() => expect($('[data-scclip]')).not.toBeNull());
    $('[data-scclip]')?.click();
    expect($('.sc-ov-yt')?.getAttribute('src')).toContain('/embed/abcdefghijk?');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect($('#sc-ov')?.hidden).toBe(true);
  });

  it('Voir la scène : lecture depuis les sources de 25 s avant à 35 s après la réplique, scène notée vue', async () => {
    const card = $('#sc-tr-rire .sc-card') as HTMLElement;
    const id = card.dataset.scopen ?? '';
    card.click();
    await vi.waitFor(() => expect(($('[data-scplay="scene"]') as HTMLButtonElement).disabled).toBe(false));
    $('[data-scplay="scene"]')?.click();
    await vi.waitFor(() => expect(played).toHaveLength(1));
    const def = SCENES.find((s) => s.id === id);
    expect(played[0]?.request).toMatchObject({ type: 'movie', id: String(idOf(def?.imdb ?? '')), imdb: def?.imdb });
    expect(played[0]?.opts).toMatchObject({ resume: 'none', startAt: QUOTE_AT - (def?.before ?? 25), stopAt: QUOTE_AT + (def?.after ?? 35) });
    expect(String(played[0]?.opts.stopLabel)).toContain('continuer le film');
    expect($('#sc-ov')?.hidden).toBe(true);
    expect(JSON.parse(localStorage.getItem('laststream.scenes.seen') ?? '{}')[id]).toBeTypeOf('number');
  });

  it('Regarder le film depuis ici, puis Commencer au début', async () => {
    played.length = 0;
    $('.sc-slide-in [data-scplay="here"]')?.click();
    await vi.waitFor(() => expect(played).toHaveLength(1));
    expect(played[0]?.opts).toEqual({ resume: 'none', startAt: expect.any(Number) });
    ($('#sc-tr-rire .sc-card') as HTMLElement).click();
    $('[data-scplay="start"]')?.click();
    await vi.waitFor(() => expect(played).toHaveLength(2));
    expect(played[1]?.opts).toEqual({ resume: 'ask' });
  });

  it('#/scenes/<id> (rangée de l’accueil) ouvre directement la fenêtre de cette scène ; un identifiant inconnu laisse la page seule', async () => {
    const def = SCENES.find((s) => s.id === 'jaws-boat');
    location.hash = '#/scenes/jaws-boat';
    await vi.waitFor(() => expect($('#sc-ov')?.hidden).toBe(false), { timeout: 5000 });
    expect($('#sc-ov-t')?.textContent).toBe('Film ' + def?.id);
    location.hash = '#/scenes/inconnue';
    await vi.waitFor(() => expect($('.sc-kick')).not.toBeNull(), { timeout: 5000 });
    await settle(100);
    expect($('#sc-ov')?.hidden).toBe(true);
  });

  it('la scène se lance dans la fenêtre (copie légère) : commandes, fin de scène, Continuer le film reprend après ; échec = message', async () => {
    const page = await import('../src/ui/scenes');
    const real = page.sceneDeps.preview;
    const calls: Array<Parameters<typeof real>[1]> = [];
    const video = document.createElement('video');
    Object.defineProperty(video, 'paused', { value: false, configurable: true });
    video.pause = () => undefined;
    let pos: number | null = null;
    page.sceneDeps.preview = (_host, o) => { calls.push(o); return { stop: () => undefined, position: () => pos, video: () => video }; };
    try {
      location.hash = '#/scenes/jaws-boat';
      await vi.waitFor(() => expect(calls).toHaveLength(1), { timeout: 5000 });
      expect(calls[0]).toMatchObject({ start: QUOTE_AT - 25, stop: QUOTE_AT + 35, request: { type: 'movie', key: expect.stringMatching(/^movie:/) } });
      expect($('.sc-live-wait')?.textContent).toContain('1080p');
      calls[0]?.onPlaying();
      expect($('#sc-ov-media')?.classList.contains('is-live')).toBe(true);
      expect($('.sc-live-tag')?.textContent).toBe('1080p légère');
      $('[data-scmute]')?.click();
      expect(video.muted).toBe(true);
      expect($('[data-scmute]')?.getAttribute('aria-pressed')).toBe('true');
      $('[data-sctoggle]')?.click();
      calls[0]?.onEnd();
      expect($('.sc-live-end')).not.toBeNull();
      $('[data-screplay]')?.click();
      expect(calls).toHaveLength(2);
      calls[1]?.onEnd();
      played.length = 0;
      pos = QUOTE_AT + 35;
      $('.sc-live-end [data-scplay="continue"]')?.click();
      await vi.waitFor(() => expect(played).toHaveLength(1));
      expect(played[0]?.opts).toEqual({ resume: 'none', startAt: QUOTE_AT + 35 });
      // Plein écran pendant la lecture dans la fenêtre : reprend à la position atteinte, s'arrête à la fin de la scène.
      let n = calls.length;
      location.hash = '#/scenes/jaws-boat-x';
      location.hash = '#/scenes/jaws-boat';
      await vi.waitFor(() => expect(calls.length).toBeGreaterThan(n), { timeout: 5000 });
      await settle(100);
      calls.at(-1)?.onPlaying();
      pos = QUOTE_AT;
      played.length = 0;
      $('.sc-ov-main [data-scplay="scene"]')?.click();
      await vi.waitFor(() => expect(played).toHaveLength(1));
      expect(played[0]?.opts).toMatchObject({ startAt: QUOTE_AT, stopAt: QUOTE_AT + 35 });
      n = calls.length;
      location.hash = '#/scenes/jaws-boat-y';
      location.hash = '#/scenes/jaws-boat';
      await vi.waitFor(() => expect(calls.length).toBeGreaterThan(n), { timeout: 5000 });
      await settle(100);
      // Rien de lisible dans la fenêtre : le film s'ouvre quand même au moment de la scène, dans le lecteur complet.
      played.length = 0;
      calls.at(-1)?.onFail('Aucune copie légère lisible ici : lance la scène en plein écran.');
      await vi.waitFor(() => expect(played).toHaveLength(1));
      expect(played[0]?.opts).toMatchObject({ startAt: QUOTE_AT - 25, stopAt: QUOTE_AT + 35, scene: { at: QUOTE_AT } });
    } finally {
      page.sceneDeps.preview = real;
    }
  });
});
