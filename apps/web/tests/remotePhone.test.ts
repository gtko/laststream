// Téléphone télécommande, côté téléphone : pavé tactile (zones, glissés, appui maintenu) et page entière (appairage,
// onglets Naviguer / Lecture, feuilles recherche et pistes, volume), avec un faux serveur (fetch + WebSocket).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, attachTouchpad, OK_RADIUS, REPEAT_DELAY, REPEAT_EVERY, STEP, swipeDir, zoneAt, type PadAction } from '../src/remote/touchpad';
import { fillList, fmt, stepVolume } from '../src/remote/phoneView';

describe('pavé tactile : décisions', () => {
  it('le centre vaut OK, les bords valent une flèche', () => {
    expect(zoneAt(0, 0)).toBe('ok');
    expect(zoneAt(OK_RADIUS - 0.01, -(OK_RADIUS - 0.01))).toBe('ok');
    expect(zoneAt(0.9, 0.1)).toBe('right');
    expect(zoneAt(-0.9, 0.3)).toBe('left');
    expect(zoneAt(0.2, -0.8)).toBe('up');
    expect(zoneAt(-0.1, 0.95)).toBe('down');
  });

  it('un glissé suit l’axe dominant, rien sous le seuil', () => {
    expect(swipeDir(STEP - 1, 0)).toBeNull();
    expect(swipeDir(STEP, 4)).toBe('right');
    expect(swipeDir(-50, 10)).toBe('left');
    expect(swipeDir(10, 60)).toBe('down');
    expect(swipeDir(5, -40)).toBe('up');
    expect(swipeDir(8, 0, 6)).toBe('right'); // seuil choisi
  });

  it('chaque cran avance l’origine d’un pas et recale l’autre axe sur le doigt', () => {
    expect(advance({ x: 0, y: 0 }, { x: 40, y: 7 }, 'right')).toEqual({ x: STEP, y: 7 });
    expect(advance({ x: 0, y: 0 }, { x: -40, y: 3 }, 'left')).toEqual({ x: -STEP, y: 3 });
    expect(advance({ x: 0, y: 0 }, { x: 5, y: 50 }, 'down')).toEqual({ x: 5, y: STEP });
    expect(advance({ x: 0, y: 0 }, { x: 2, y: -50 }, 'up')).toEqual({ x: 2, y: -STEP });
  });
});

describe('affichage du téléphone : petits calculs', () => {
  it('durées et volume', () => {
    expect(fmt(65)).toBe('1:05');
    expect(fmt(3725)).toBe('1:02:05');
    expect(fmt(-3)).toBe('0:00');
    expect(stepVolume(0.7, 1)).toBe(0.8);
    expect(stepVolume(0.95, 1)).toBe(1);
    expect(stepVolume(0.05, -1)).toBe(0);
  });

  it('liste de pistes : « Aucun » coché quand rien ne l’est, pas de reconstruction si rien ne change', () => {
    const box = document.createElement('div');
    fillList(box, 'subs', [{ id: 's1', label: 'Français', on: false }], 'Aucun');
    expect([...box.children].map((b) => [b.textContent, b.getAttribute('aria-checked')])).toEqual([['Aucun', 'true'], ['Français', 'false']]);
    const first = box.firstElementChild;
    fillList(box, 'subs', [{ id: 's1', label: 'Français', on: false }], 'Aucun');
    expect(box.firstElementChild).toBe(first);
  });
});

/** Pointeur simulé (jsdom n'a pas de vraie géométrie : le pavé fait 300 × 300 en haut à gauche). */
function pointer(type: string, x: number, y: number, id = 1): Event {
  const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperty(e, 'pointerId', { value: id });
  return e;
}

describe('pavé tactile : gestes', () => {
  let pad: HTMLElement;
  let got: [PadAction, boolean][];
  let detach: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    pad = document.createElement('div');
    // eslint-disable-next-line laststream/no-html-sink -- gabarit de test
    pad.innerHTML = '<button data-pad-key="left">g</button>';
    document.body.append(pad);
    pad.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 300, right: 300, bottom: 300, x: 0, y: 0, toJSON: () => ({}) });
    got = [];
    detach = attachTouchpad(pad, (a, r) => got.push([a, r]));
  });
  afterEach(() => { detach(); pad.remove(); vi.useRealTimers(); });

  it('toucher le centre : OK ; toucher un bord : la flèche', () => {
    pad.dispatchEvent(pointer('pointerdown', 150, 150));
    pad.dispatchEvent(pointer('pointerup', 150, 150));
    pad.dispatchEvent(pointer('pointerdown', 290, 150));
    pad.dispatchEvent(pointer('pointerup', 290, 150));
    expect(got).toEqual([['ok', false], ['right', false]]);
    expect(pad.dataset.press).toBeUndefined();
  });

  it('glisser déplace d’un cran par tranche, sans flèche au lâcher', () => {
    pad.dispatchEvent(pointer('pointerdown', 100, 150));
    pad.dispatchEvent(pointer('pointermove', 105, 150)); // tremblement : rien
    for (let x = 110; x <= 110 + STEP * 3; x += 10) pad.dispatchEvent(pointer('pointermove', x, 152));
    pad.dispatchEvent(pointer('pointermove', 50, 152, 2)); // autre doigt : ignoré
    pad.dispatchEvent(pointer('pointerup', 100 + STEP * 3, 152));
    expect(got).toEqual([['right', false], ['right', false], ['right', false]]);
  });

  it('garder le doigt sur un bord répète la flèche ; un geste annulé ne joue rien', () => {
    pad.dispatchEvent(pointer('pointerdown', 150, 5));
    vi.advanceTimersByTime(REPEAT_DELAY + REPEAT_EVERY * 2);
    pad.dispatchEvent(pointer('pointerup', 150, 5));
    expect(got).toEqual([['up', true], ['up', true], ['up', true]]);
    got.length = 0;
    pad.dispatchEvent(pointer('pointerdown', 150, 295));
    pad.dispatchEvent(pointer('pointercancel', 150, 295));
    vi.advanceTimersByTime(REPEAT_DELAY * 2);
    expect(got).toEqual([]);
  });

  it('les boutons du pavé marchent au clavier, mais pas en double après un toucher', () => {
    const left = pad.querySelector('button') as HTMLButtonElement;
    vi.setSystemTime(10_000);
    left.click();
    expect(got).toEqual([['left', false]]);
    pad.dispatchEvent(pointer('pointerdown', 5, 150));
    pad.dispatchEvent(pointer('pointerup', 5, 150));
    left.click();
    expect(got).toEqual([['left', false], ['left', false]]);
    pad.dispatchEvent(pointer('pointerdown', 5, 150, 3));
    pad.dispatchEvent(pointer('pointerdown', 150, 150, 4)); // deuxième doigt pendant le premier : ignoré
    pad.dispatchEvent(pointer('pointerup', 5, 150, 3));
    expect(got.length).toBe(3);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Page entière, avec un faux serveur.

class FakeSocket {
  static last: FakeSocket | null = null;
  static OPEN = 1;
  readyState = 1;
  sent: Record<string, unknown>[] = [];
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  constructor(public url: string) { FakeSocket.last = this; }
  send(raw: string): void { this.sent.push(JSON.parse(raw).c); }
  push(m: object): void { this.onmessage?.({ data: JSON.stringify(m) }); }
  close(): void { /* rien */ }
}

const ID = 'A'.repeat(22);
const KEY = 'b'.repeat(22);
const PLAYER = {
  title: 'Dune', sub: 'Partie deux', ready: true, paused: true, time: 60, dur: 600, vol: 0.5, muted: false,
  audio: [{ id: 'a1', label: 'Français', on: true }, { id: 'a2', label: 'English', on: false }], subs: [{ id: 's1', label: 'FR', on: false }], canNext: true, canSkip: false,
};

async function mount(): Promise<FakeSocket> {
  vi.resetModules();
  localStorage.clear();
  history.replaceState(null, '', '/#/telecommande/' + ID + '.' + KEY);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ rid: 'r1', token: 'tok' }), { status: 200 })));
  vi.stubGlobal('WebSocket', FakeSocket);
  const request = vi.fn(async () => ({ release: async () => undefined }));
  Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
  await import('../src/remote/phone');
  await vi.waitFor(() => expect(FakeSocket.last).not.toBeNull());
  const ws = FakeSocket.last as FakeSocket;
  ws.push({ t: 'hello', screen: true, state: { player: null } });
  expect(request).toHaveBeenCalledWith('screen');
  return ws;
}

const $ = (sel: string): HTMLElement => document.querySelector(sel) as HTMLElement;

describe('page du téléphone', () => {
  beforeEach(() => { FakeSocket.last = null; });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('appairage puis pavé : la clé sort de l’adresse, Lecture caché tant que rien ne joue', async () => {
    const ws = await mount();
    expect(location.hash).toBe('#/telecommande/' + ID);
    expect(ws.url).toContain('/remote/' + ID + '/ws?t=tok');
    expect($('[data-live]').hidden).toBe(false);
    expect($('[data-panel="pad"]').hidden).toBe(false);
    expect($('[data-tab-toggle]').hidden).toBe(true);
    $('[data-pad-key="ok"]').click();
    $('[data-cmd="back"]').click();
    $('[data-cmd="home"]').click();
    expect(ws.sent).toEqual([{ a: 'ok' }, { a: 'back' }, { a: 'home' }]);
  });

  it('un film démarre : onglet Lecture, commandes, pistes et volume ; il s’arrête : retour au pavé', async () => {
    const ws = await mount();
    ws.push({ t: 'state', s: { player: PLAYER } });
    expect($('[data-panel="play"]').hidden).toBe(false);
    expect($('[data-panel="pad"]').hidden).toBe(true);
    expect($('[data-panel="play"] [data-now-title]').textContent).toBe('Dune');
    expect($('[data-next]').hidden).toBe(false);
    expect($('[data-skip]').hidden).toBe(true);
    expect($('[data-left]').textContent).toBe('-9:00');

    ($('[data-panel="play"] [data-toggle]')).click();
    $('[data-cmd="fwd"]').click();
    $('[data-vol-step="1"]').click();
    $('[data-mute]').click();
    expect(ws.sent).toEqual([{ a: 'toggle' }, { a: 'seek', by: 10 }, { a: 'vol', v: 0.6 }, { a: 'mute', on: true }]);
    expect($('[data-vol-bar]').style.width).toBe('60%');

    ws.sent.length = 0;
    $('[data-tracks-btn]').click();
    expect($('[data-sheet="tracks"]').hidden).toBe(false);
    expect($('[data-scrim]').hidden).toBe(false);
    ($('[data-list="audio"] [data-id="a2"]')).click();
    ($('[data-list="subs"] [data-id=""]')).click();
    expect(ws.sent).toEqual([{ a: 'audio', id: 'a2' }, { a: 'sub', id: null }]);
    expect($('[data-list="audio"] [data-id="a2"]').getAttribute('aria-checked')).toBe('true');
    $('[data-scrim]').click();
    expect($('[data-sheet="tracks"]').hidden).toBe(true);

    const seek = $('[data-seek]') as HTMLInputElement;
    seek.value = '300';
    seek.dispatchEvent(new Event('input'));
    expect($('[data-time]').textContent).toBe('5:00');
    seek.dispatchEvent(new Event('change'));
    expect(ws.sent.at(-1)).toEqual({ a: 'seekTo', t: 300 });

    // Retour au pavé pendant la lecture : la carte « en cours » garde la pause sous la main.
    $('[data-tab-toggle]').click();
    expect($('[data-panel="pad"]').hidden).toBe(false);
    expect($('[data-mini]').hidden).toBe(false);
    $('.rp-mini-open').click();
    expect($('[data-panel="play"]').hidden).toBe(false);

    $('[data-tracks-btn]').click();
    ws.push({ t: 'state', s: { player: null } });
    expect($('[data-panel="pad"]').hidden).toBe(false);
    expect($('[data-sheet="tracks"]').hidden).toBe(true);
    expect($('[data-tab-toggle]').hidden).toBe(true);
  });

  it('recherche : feuille du haut, texte envoyé en direct puis à la validation', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const ws = await mount();
      $('[data-sheet-open="search"]').click();
      expect($('[data-sheet="search"]').hidden).toBe(false);
      const q = $('[data-q]') as HTMLInputElement;
      q.value = 'dune';
      q.dispatchEvent(new Event('input'));
      vi.advanceTimersByTime(450);
      expect(ws.sent).toEqual([{ a: 'search', q: 'dune' }]);
      $('[data-search]').dispatchEvent(new Event('submit', { cancelable: true }));
      expect(ws.sent.length).toBe(2);
      expect($('[data-sheet="search"]').hidden).toBe(true);
      $('[data-sheet-open="search"]').click();
      $('[data-sheet-close]').click();
      expect($('[data-sheet="search"]').hidden).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('écran hors ligne : message, plus de commandes de lecture', async () => {
    const ws = await mount();
    ws.push({ t: 'state', s: { player: PLAYER } });
    ws.push({ t: 'screen', online: false });
    expect($('[data-msg]').hidden).toBe(false);
    expect($('[data-panel="play"]').hidden).toBe(true);
    expect($('[data-status]').classList.contains('is-on')).toBe(false);
  });
});
