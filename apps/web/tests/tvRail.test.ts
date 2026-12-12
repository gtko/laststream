// Rail latéral du mode TV (maquette A) : entrées, page marquée, amis en ligne, ouverture à la flèche gauche, haut / bas,
// sortie par la droite ou Retour, profil enfant sans rail.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ kid: false, subs: new Set<(s: any) => void>(), st: { friends: [] as any[], household: [] as any[] } }));

vi.mock('../src/player/sessionLoader', () => ({ isPlayerFull: () => false }));
vi.mock('../src/ui/downloadBtn.js', () => ({ downloadsAllowed: () => true, avail: () => ({ ok: true }), badgeHTML: (cls: string) => '<span class="dl-badge ' + cls + '" data-dl-badge hidden>0</span>' }));
vi.mock('../src/data/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isKidProfile: () => h.kid,
  isServerMode: () => true,
  isProfileLocked: () => false,
}));
vi.mock('../src/data/socialStore', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getState: () => h.st,
  subscribe: (fn: (s: any) => void) => { h.subs.add(fn); return () => h.subs.delete(fn); },
}));

import { currentEntry, mountTvRail, onlineCount, openTvRail, railEntries, railHTML } from '../src/ui/tvRail';
import { onTvArrow } from '../src/ui/tvNav';
import { focusFirstOnScreen } from '../src/remote/spatial';

const key = (el: Element | Window, k: string) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e;
};

/** jsdom ne calcule aucune boîte : chaque élément reçoit la sienne. */
function place(el: HTMLElement, left: number, top: number, width = 120, height = 50) {
  el.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  el.getClientRects = () => [el.getBoundingClientRect()] as unknown as DOMRectList;
}

describe('contenu du rail', () => {
  it('entrées dans l’ordre, Streaming et Ensemble selon les options', () => {
    const ids = (o: Parameters<typeof railEntries>[0]) => railEntries(o).map((e) => e.id);
    expect(ids({ social: false, streaming: false, canSwitch: false })).toEqual(['search', 'home', 'tonight', 'series', 'films', 'scenes', 'tv', 'documentaires', 'library', 'settings']);
    expect(ids({ social: true, streaming: true, canSwitch: true })).toContain('streaming');
    expect(ids({ social: true, streaming: true, canSwitch: true })).toContain('ensemble');
    const social = railEntries({ social: true, streaming: false, canSwitch: false });
    expect(social.map((e) => e.id).slice(-4)).toEqual(['ensemble', 'friends', 'library', 'settings']);
    const friends = social.find((e) => e.id === 'friends')!;
    expect(friends.href).toBe('#/friends');
    expect(friends.attrs).toContain('data-soc-open');
    expect(currentEntry('#/friends')).toBe('friends');
    expect(ids({ social: false, streaming: false, canSwitch: false, downloads: true })).toContain('downloads');
  });

  it('menu du profil : actions selon le compte', () => {
    const box = document.createElement('div');
    box.innerHTML = railHTML({ social: false, streaming: false, canSwitch: true, server: true, owner: true, feedback: true }, '', 0);
    const ids = Array.from(box.querySelectorAll<HTMLElement>('.tvr-plist .tvr-i')).map((el) => el.dataset.tvr);
    expect(ids).toEqual(['switch', 'stats', 'features', 'admin', 'feedback', 'logout']);
    box.innerHTML = railHTML({ social: false, streaming: false, canSwitch: false }, '', 0);
    expect(Array.from(box.querySelectorAll<HTMLElement>('.tvr-plist .tvr-i')).map((el) => el.dataset.tvr)).toEqual(['stats', 'features']);
    expect(currentEntry('#/stats')).toBe('profile');
    expect(currentEntry('#/downloads')).toBe('downloads');
  });

  it('page marquée d’après l’adresse', () => {
    expect(currentEntry('')).toBe('home');
    expect(currentEntry('#/')).toBe('home');
    expect(currentEntry('#/series')).toBe('series');
    expect(currentEntry('#/tele/soir')).toBe('tv');
    expect(currentEntry('#/search?q=x')).toBe('search');
    expect(currentEntry('#/seriesx')).toBe('');
    expect(currentEntry('#/title/movie/1')).toBe('');
  });

  it('amis en ligne comptés une fois, hors ligne ignorés', () => {
    expect(onlineCount({ friends: [{ pid: 'a', status: 'online' }, { pid: 'b', status: 'offline' }], household: [{ pid: 'a', status: 'online' }, { pid: 'c', status: 'away' }] })).toBe(2);
    expect(onlineCount({ friends: [] })).toBe(0);
  });

  it('HTML : page marquée, pastille Ensemble, changement de profil', () => {
    const html = railHTML({ social: true, streaming: false, canSwitch: true }, 'films', 3);
    const box = document.createElement('div');
    box.innerHTML = html;
    expect(box.querySelector('[data-tvr="films"]')!.getAttribute('aria-current')).toBe('page');
    expect(box.querySelector('[data-tvr="ensemble"] .tvr-online')!.textContent).toContain('3');
    expect(box.querySelector('[data-tvr="profile"][data-tvr-profile]')).not.toBeNull();
    expect(box.querySelector('.tvr-pmenu[hidden] [data-nav-switch]')).not.toBeNull();
    const local = document.createElement('div');
    local.innerHTML = railHTML({ social: false, streaming: false, canSwitch: false }, '', 0);
    expect(local.querySelector('[data-nav-switch]')).toBeNull();
    expect(local.querySelector('.tvr-online')).toBeNull();
  });
});

describe('à la télécommande', () => {
  beforeEach(() => {
    document.documentElement.dataset.device = 'tv';
    location.hash = '#/films';
  });
  afterEach(() => {
    document.getElementById('tv-rail')?.remove();
    document.getElementById('app')?.remove();
    document.documentElement.classList.remove('has-tv-rail', 'tv-rail-open');
    delete document.documentElement.dataset.device;
    h.kid = false;
  });

  function page() {
    const app = document.createElement('div');
    app.id = 'app';
    app.innerHTML = '<button class="btn btn-primary" id="play">Lecture</button><button id="other">Autre</button>';
    document.body.appendChild(app);
    place(document.getElementById('play')!, 140, 300);
    place(document.getElementById('other')!, 300, 300);
    return app;
  }

  function mounted() {
    mountTvRail();
    const r = document.getElementById('tv-rail')!;
    r.querySelectorAll<HTMLElement>('.tvr-i').forEach((el, i) => place(el, 20, 80 + i * 50, 52, 46));
    return r;
  }

  it('flèche gauche au bord de la page : le rail s’ouvre sur la page affichée ; droite rend le focus', () => {
    page();
    const r = mounted();
    expect(document.documentElement.classList.contains('has-tv-rail')).toBe(true);
    const play = document.getElementById('play')!;
    play.focus();
    const e = key(window, 'ArrowLeft');
    onTvArrow(e);
    expect((document.activeElement as HTMLElement).dataset.tvr).toBe('films');
    expect(r.classList.contains('is-open')).toBe(true);

    key(document.activeElement!, 'ArrowDown');
    expect((document.activeElement as HTMLElement).dataset.tvr).toBe('scenes');
    key(document.activeElement!, 'ArrowUp');
    key(document.activeElement!, 'ArrowUp');
    expect((document.activeElement as HTMLElement).dataset.tvr).toBe('series');

    const right = key(document.activeElement!, 'ArrowRight');
    expect(right.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(play);
    expect(r.classList.contains('is-open')).toBe(false);
  });

  it('Retour (Échap) referme aussi ; la navigation de la page ignore le rail', () => {
    page();
    mounted();
    document.getElementById('other')!.focus();
    expect(openTvRail()).toBe(true);
    key(document.activeElement!, 'Escape');
    expect(document.activeElement!.id).toBe('other');
    // Gauche depuis « Autre » : le bouton de gauche de la page, pas le rail.
    onTvArrow(key(window, 'ArrowLeft'));
    expect(document.activeElement!.id).toBe('play');
  });

  it('choisir une entrée referme le rail', () => {
    page();
    const r = mounted();
    openTvRail();
    (r.querySelector('[data-tvr="series"]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(r.classList.contains('is-open')).toBe(false);
  });

  it('OK sur l’avatar : menu du profil à la place de la liste ; Retour revient à l’avatar', () => {
    page();
    const r = mounted();
    openTvRail();
    const me = r.querySelector<HTMLElement>('[data-tvr-profile]')!;
    me.focus();
    me.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(r.classList.contains('is-profile')).toBe(true);
    expect(me.getAttribute('aria-expanded')).toBe('true');
    expect((document.activeElement as HTMLElement).dataset.tvr).toBe('switch');
    key(document.activeElement!, 'ArrowDown');
    expect((document.activeElement as HTMLElement).dataset.tvr).toBe('stats');
    key(document.activeElement!, 'Escape');
    expect(r.classList.contains('is-profile')).toBe(false);
    expect(document.activeElement).toBe(me);
    expect(r.classList.contains('is-open')).toBe(true);
  });

  it('amis en ligne en direct dans Ensemble', () => {
    page();
    mounted();
    h.st = { friends: [{ pid: 'a', status: 'online' }], household: [] };
    h.subs.forEach((f) => f(h.st));
    expect(document.querySelector('[data-tvr="ensemble"] .tvr-online')?.textContent ?? '').toContain('1');
  });

  it('profil enfant : pas de rail', () => {
    h.kid = true;
    page();
    mountTvRail();
    expect(document.documentElement.classList.contains('has-tv-rail')).toBe(false);
    expect(openTvRail()).toBe(false);
  });

  it('bouton principal de l’écran au besoin', () => {
    page();
    expect(focusFirstOnScreen()).toBe(true);
    expect(document.activeElement!.id).toBe('play');
  });
});

describe('sur bureau, à la souris', () => {
  const mq = (wide: boolean) => vi.fn(() => ({ matches: wide, addEventListener: () => undefined })) as unknown as typeof matchMedia;
  const real = globalThis.matchMedia;
  afterEach(() => {
    document.getElementById('tv-rail')?.remove();
    document.documentElement.classList.remove('has-tv-rail', 'tv-rail-open');
    globalThis.matchMedia = real;
    h.kid = false;
  });

  it('écran large : rail posé hors TV, ouvert au survol puis refermé', () => {
    globalThis.matchMedia = mq(true);
    location.hash = '#/series';
    mountTvRail();
    const r = document.getElementById('tv-rail')!;
    expect(r.hidden).toBe(false);
    expect(document.documentElement.classList.contains('has-tv-rail')).toBe(true);
    expect(r.querySelector('[data-tvr="series"]')!.getAttribute('aria-current')).toBe('page');
    r.dispatchEvent(new MouseEvent('mouseenter'));
    expect(r.classList.contains('is-open')).toBe(true);
    expect(document.documentElement.classList.contains('tv-rail-open')).toBe(false); // pas de couche Retour au survol
    r.dispatchEvent(new MouseEvent('mouseleave'));
    expect(r.classList.contains('is-open')).toBe(false);
  });

  it('un clic sur une entrée referme le rail sans voler le focus', () => {
    globalThis.matchMedia = mq(true);
    mountTvRail();
    const r = document.getElementById('tv-rail')!;
    r.dispatchEvent(new MouseEvent('mouseenter'));
    (r.querySelector('[data-tvr="films"]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(r.classList.contains('is-open')).toBe(false);
    expect(r.classList.contains('is-hover')).toBe(false);
  });

  it('clic sur l’avatar : menu du profil, refermé en quittant le rail', () => {
    globalThis.matchMedia = mq(true);
    mountTvRail();
    const r = document.getElementById('tv-rail')!;
    r.dispatchEvent(new MouseEvent('mouseenter'));
    (r.querySelector('[data-tvr-profile]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(r.classList.contains('is-profile')).toBe(true);
    expect(r.querySelector('.tvr-list')!.hasAttribute('hidden')).toBe(true);
    (r.querySelector('[data-tvr-back]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(r.classList.contains('is-profile')).toBe(false);
    (r.querySelector('[data-tvr-profile]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    r.dispatchEvent(new MouseEvent('mouseleave'));
    expect(r.classList.contains('is-profile')).toBe(false);
    expect(r.classList.contains('is-open')).toBe(false);
  });

  it('écran étroit : pas de rail (barre du haut et barre du bas)', () => {
    globalThis.matchMedia = mq(false);
    mountTvRail();
    expect(document.documentElement.classList.contains('has-tv-rail')).toBe(false);
  });
});
