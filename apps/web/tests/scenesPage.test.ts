// Page « Scènes cultes » (#/scenes, LAST-1728) : carrousel des 10 du jour, humeurs, rangées, fenêtre d'une scène et
// lecture depuis les sources (début, fin de la scène, message de fin). Réseau simulé ; la lecture est interceptée.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { SCENES } from '../src/data/scenesCatalog';

const played: Array<{ request: Record<string, unknown>; opts: Record<string, unknown> }> = [];
const QUOTE_AT = 600;
/** Réplique introuvable dans les sous-titres en ligne (/lt/quote rend {}). */
let quoteEmpty = false;
const quoteBodies: Array<{ query?: string; language?: string }> = [];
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
      const body = JSON.parse(String(init?.body ?? '{}')) as { query?: string; language?: string; candidates?: Array<{ id: number }> };
      quoteBodies.push(body);
      if (quoteEmpty) return new Response('{}', { status: 200 });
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
  page.sceneDeps.preview = () => ({ stop: () => undefined, release: () => undefined, position: () => null, video: () => null });
}, 30000);

describe('page Scènes cultes', () => {
  it('carrousel des 10 scènes du jour, sans révélation, et rangées par humeur remplies', async () => {
    expect($('.sc-kick')?.textContent).toBe('Scènes cultes · Scène du jour 1 sur 10');
    expect($$('.sc-th')).toHaveLength(10);
    expect($('.sc-quote')?.textContent).toMatch(/^« .+ »$/);
    await vi.waitFor(() => expect($$('#sc-tr-rire .sc-card').length).toBeGreaterThan(2));
    expect($$('.sc-row')).toHaveLength(6);
    const spoilerIds = new Set(SCENES.filter((s) => s.spoiler).map((s) => s.id));
    const slideId = $('.sc-slide-in [data-screel]')?.dataset.scid ?? '';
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
    const card = $('#sc-tr-rire .sc-card:not(.is-spoil)') as HTMLElement;
    location.hash = '#/scenes/' + (card.dataset.scopen ?? '');
    await vi.waitFor(() => expect($('#sc-ov')?.hidden).toBe(false), { timeout: 5000 });
    await vi.waitFor(() => expect($('#sc-ov-status')?.textContent).toBe('Réplique retrouvée à 0 h 10.'));
    expect(($('[data-scplay="scene"]') as HTMLButtonElement).disabled).toBe(false);
    await vi.waitFor(() => expect($('[data-scclip]')).not.toBeNull());
    $('[data-scclip]')?.click();
    expect($('.sc-ov-yt')?.getAttribute('src')).toContain('/embed/abcdefghijk?');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect($('#sc-ov')?.hidden).toBe(true);
  });

  it('Voir la scène : lecture depuis les sources de 25 s avant à 35 s après la réplique, scène notée vue', async () => {
    await vi.waitFor(() => expect($('#sc-tr-rire .sc-card:not(.is-spoil)')).not.toBeNull(), { timeout: 5000 });
    const id = ($('#sc-tr-rire .sc-card:not(.is-spoil)') as HTMLElement).dataset.scopen ?? '';
    location.hash = '#/scenes';
    location.hash = '#/scenes/' + id;
    await vi.waitFor(() => expect($('#sc-ov')?.hidden).toBe(false), { timeout: 5000 });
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
    location.hash = '#/scenes/jaws-boat-q';
    location.hash = '#/scenes/jaws-boat';
    await vi.waitFor(() => expect($('#sc-ov')?.hidden).toBe(false), { timeout: 5000 });
    $('[data-scplay="start"]')?.click();
    await vi.waitFor(() => expect(played).toHaveLength(2));
    expect(played[1]?.opts).toEqual({ resume: 'ask' });
    location.hash = '#/scenes';
    await vi.waitFor(() => expect($('.sc-kick')).not.toBeNull(), { timeout: 5000 });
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
    page.sceneDeps.preview = (_host, o) => { calls.push(o); return { stop: () => undefined, release: () => undefined, position: () => pos, video: () => video }; };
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
      // Rien de lisible dans la fenêtre : un message, jamais le film complet ouvert d'office.
      played.length = 0;
      calls.at(-1)?.onFail('Aucune copie légère lisible ici : lance la scène en plein écran.');
      await settle(100);
      expect(played).toHaveLength(0);
      expect($('.sc-live-note')?.textContent).toContain('Aucune copie légère');
      expect($('#sc-ov')?.hidden).toBe(false);
    } finally {
      page.sceneDeps.preview = real;
    }
  });

  it('fenêtre ouverte : le focus est sur la fenêtre, pas sur un bouton (Entrée ne lance pas le film complet)', async () => {
    location.hash = '#/scenes/jaws-boat-z';
    location.hash = '#/scenes/jaws-boat';
    await vi.waitFor(() => expect($('#sc-ov')?.hidden).toBe(false), { timeout: 5000 });
    expect(document.activeElement?.classList.contains('sc-box')).toBe(true);
    await settle(100);
    expect((document.activeElement as HTMLElement | null)?.dataset.scplay).toBeUndefined();
  });

  it('réplique introuvable en ligne : traduction essayée, puis recherche dans la copie de la fenêtre ; plein écran = recherche dans la copie du lecteur', async () => {
    const page = await import('../src/ui/scenes');
    const { resetSceneCaches } = await import('../src/data/scenes');
    const real = page.sceneDeps.preview;
    const calls: Array<Parameters<typeof real>[1]> = [];
    page.sceneDeps.preview = (_host, o) => { calls.push(o); return { stop: () => undefined, release: () => undefined, position: () => null, video: () => null }; };
    quoteEmpty = true;
    resetSceneCaches();
    try {
      quoteBodies.length = 0;
      location.hash = '#/scenes/shrek-onions';
      await vi.waitFor(() => expect(calls).toHaveLength(1), { timeout: 5000 });
      expect(quoteBodies.filter((q) => /ogres/i.test(q.query ?? ''))).toMatchObject([{ query: 'Ogres are like onions.', language: 'en-US' }, { query: 'Les ogres, c’est comme les oignons.', language: 'fr-FR' }]);
      expect(calls[0]).toMatchObject({ start: null, stop: null, find: { imdb: 'tt0126029', lines: ['Ogres are like onions.', 'Les ogres, c’est comme les oignons.'], before: 25, after: 35 } });
      expect($('#sc-ov-status')?.textContent).toContain('copie disponible');
      expect(($('[data-scplay="scene"]') as HTMLButtonElement).disabled).toBe(false);
      // Sans moment : le lecteur complet part du début et cherche la réplique dans sa copie.
      played.length = 0;
      $('.sc-ov-main [data-scplay="scene"]')?.click();
      await vi.waitFor(() => expect(played).toHaveLength(1));
      expect(played[0]?.opts).toMatchObject({ resume: 'none', startAt: 0, scene: { at: null, lines: ['Ogres are like onions.', 'Les ogres, c’est comme les oignons.'] } });
      // Retrouvée dans la copie de la fenêtre : moment affiché, et le plein écran part de là.
      location.hash = '#/scenes/shrek-onions-x';
      location.hash = '#/scenes/shrek-onions';
      await vi.waitFor(() => expect(calls.filter((c) => !c.muted).length).toBeGreaterThan(1), { timeout: 5000 });
      calls.filter((c) => !c.muted).at(-1)?.onLocated?.(1669);
      expect($('#sc-ov-status')?.textContent).toBe('Réplique retrouvée à 0 h 27.');
      played.length = 0;
      $('.sc-ov-main [data-scplay="scene"]')?.click();
      await vi.waitFor(() => expect(played).toHaveLength(1));
      expect(played[0]?.opts).toMatchObject({ startAt: 1669 - 25, stopAt: 1669 + 35, scene: { at: 1669 } });
    } finally {
      quoteEmpty = false;
      page.sceneDeps.preview = real;
    }
  });

  it('carte choisie un moment : la scène s’y lit en aperçu muet ; on la quitte, l’aperçu s’arrête', async () => {
    const page = await import('../src/ui/scenes');
    const real = page.sceneDeps.preview;
    const calls: Array<{ host: HTMLElement; o: Parameters<typeof real>[1] }> = [];
    let stopped = 0;
    page.sceneDeps.preview = (host, o) => { calls.push({ host, o }); return { stop: () => { stopped++; }, release: () => undefined, position: () => null, video: () => null }; };
    try {
      location.hash = '#/scenes';
      await vi.waitFor(() => expect($$('#sc-tr-rire .sc-card:not(.is-spoil)').length).toBeGreaterThan(1), { timeout: 5000 });
      await settle(500); // rangées redessinées une fois toutes les fiches reçues
      const [a, b] = $$('#sc-tr-rire .sc-card:not(.is-spoil)') as [HTMLElement, HTMLElement];
      a.focus();
      await settle(400);
      b.focus(); // passée trop vite : rien ne se lance
      await settle(1900);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.host.closest('.sc-card')).toBe(b);
      expect(calls[0]?.o.muted).toBe(true);
      calls[0]?.o.onPlaying();
      expect(b.classList.contains('is-peek')).toBe(true);
      $('.pill')?.focus();
      expect(b.classList.contains('is-peek')).toBe(false);
      expect(stopped).toBeGreaterThan(0);
    } finally {
      page.sceneDeps.preview = real;
    }
  });

  it('Voir la scène : les scènes du jour à la suite en plein écran, les 2 suivantes préparées d’avance, ← → et fin de scène enchaînent', async () => {
    const page = await import('../src/ui/scenes');
    const real = page.sceneDeps.preview;
    type Call = { o: Parameters<typeof real>[1]; released: number; stopped: number };
    const calls: Call[] = [];
    const video = document.createElement('video');
    page.sceneDeps.preview = (_host, o) => {
      const c: Call = { o, released: 0, stopped: 0 };
      calls.push(c);
      return { stop: () => { c.stopped++; }, release: () => { c.released++; }, position: () => null, video: () => video };
    };
    try {
      location.hash = '#/scenes';
      await vi.waitFor(() => expect($('.sc-slide-in [data-screel="day"]')).not.toBeNull(), { timeout: 5000 });
      const firstId = $('.sc-slide-in [data-screel]')?.dataset.scid ?? '';
      $('.sc-slide-in [data-screel]')?.click();
      expect($('.sc-reel')).not.toBeNull();
      const n0 = Number(/Scène (\d+)/.exec($('.sc-rl-kick')?.textContent ?? '')?.[1]);
      expect($('.sc-rl-kick')?.textContent).toBe('Scène ' + n0 + ' sur 10 · Scènes du jour');
      await vi.waitFor(() => expect(calls).toHaveLength(3));
      // Toutes préparées en attente ; seule la scène affichée est lancée.
      expect(calls.every((c) => c.o.hold === true)).toBe(true);
      expect(calls.map((c) => c.released)).toEqual([1, 0, 0]);
      expect(calls[0]?.o.request.key).toBe('movie:' + idOf(SCENES.find((d) => d.id === firstId)?.imdb ?? ''));
      expect($$('.sc-rl-segs i')).toHaveLength(10);
      calls[1]?.o.onReady?.();
      expect($('.sc-rl-nx small')?.textContent).toBe('Ensuite · Prête');
      calls[0]?.o.onPlaying();
      expect(JSON.parse(localStorage.getItem('laststream.scenes.seen') ?? '{}')[firstId]).toBeTypeOf('number');
      // Fin de la scène : la suivante (déjà prête) part, une nouvelle est préparée, la première est libérée.
      calls[0]?.o.onEnd();
      expect($('.sc-rl-kick')?.textContent).toBe('Scène ' + ((n0 % 10) + 1) + ' sur 10 · Scènes du jour');
      expect(calls[1]?.released).toBe(1);
      expect(calls[0]?.stopped).toBe(1);
      await vi.waitFor(() => expect(calls).toHaveLength(4));
      // ← revient en arrière, et boucle de la première à la dernière.
      const reel = $('.sc-reel') as HTMLElement;
      reel.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      expect($('.sc-rl-kick')?.textContent).toBe('Scène ' + n0 + ' sur 10 · Scènes du jour');
      for (let i = 0; i < n0; i++) reel.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      expect($('.sc-rl-kick')?.textContent).toBe('Scène 10 sur 10 · Scènes du jour');
      // Film complet depuis la scène : ferme l'enchaînement, part du moment de la scène.
      played.length = 0;
      $('[data-rlfilm]')?.click();
      expect($('.sc-reel')).toBeNull();
      await vi.waitFor(() => expect(played).toHaveLength(1));
      expect(played[0]?.opts).toMatchObject({ resume: 'none', startAt: expect.any(Number) });
      expect(calls.every((c) => c.stopped === 1)).toBe(true);
    } finally {
      page.sceneDeps.preview = real;
    }
  });

  it('carte d’une rangée : ses scènes à la suite ; scène illisible = message puis la suivante ; Échap ferme', async () => {
    const page = await import('../src/ui/scenes');
    const real = page.sceneDeps.preview;
    const calls: Array<Parameters<typeof real>[1]> = [];
    page.sceneDeps.preview = (_host, o) => { calls.push(o); return { stop: () => undefined, release: () => undefined, position: () => null, video: () => null }; };
    try {
      location.hash = '#/scenes-x';
      location.hash = '#/scenes';
      await vi.waitFor(() => expect($$('#sc-tr-rire .sc-card:not(.is-spoil)').length).toBeGreaterThan(2), { timeout: 5000 });
      await settle(300);
      const cards = $$('#sc-tr-rire .sc-card:not(.is-spoil)');
      cards[1]?.click();
      expect($('.sc-rl-kick')?.textContent).toBe('Scène 2 sur ' + cards.length + ' · Pour rire');
      await vi.waitFor(() => expect(calls).toHaveLength(3));
      calls[0]?.onFail('Aucune copie prête pour ce film pour l’instant.');
      expect($('.sc-rl-msg')?.textContent).toContain('Aucune copie prête');
      await vi.waitFor(() => expect($('.sc-rl-kick')?.textContent).toBe('Scène 3 sur ' + cards.length + ' · Pour rire'), { timeout: 5000 });
      ($('.sc-reel') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect($('.sc-reel')).toBeNull();
      expect($('#sc-ov')?.hidden).toBe(true);
    } finally {
      page.sceneDeps.preview = real;
    }
  });
});
