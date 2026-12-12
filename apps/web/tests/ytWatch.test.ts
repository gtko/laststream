import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { videoResumeList } from '../src/data/videoResume';
import { isVideoSeen, resetSeenForTests } from '../src/data/videoSeen';
import { ccPref, mountYoutubeWatch, watchHTML, type PlayerOpts, type YtPlayer } from '../src/ui/channels/ytWatch';

const ID = 'dQw4w9WgXcQ';

type Fake = YtPlayer & { st: number; t: number; vol: number; muted: boolean };

function fakePlayer(over: Partial<YtPlayer> = {}): Fake {
  const p: Fake = {
    st: 2, t: 100, vol: 80, muted: false,
    getCurrentTime: () => p.t,
    getDuration: () => 600,
    getVideoLoadedFraction: () => 0.5,
    getPlayerState: () => p.st,
    pauseVideo: vi.fn(() => { p.st = 2; }),
    playVideo: vi.fn(() => { p.st = 1; }),
    seekTo: vi.fn((s: number) => { p.t = s; }),
    isMuted: () => p.muted,
    mute: vi.fn(() => { p.muted = true; }),
    unMute: vi.fn(() => { p.muted = false; }),
    getVolume: () => p.vol,
    setVolume: vi.fn((v: number) => { p.vol = v; }),
    loadModule: vi.fn(),
    unloadModule: vi.fn(),
    destroy: vi.fn(),
    getVideoData: () => ({ title: 'Une vidéo', author: 'Science' }),
    ...over,
  };
  return p;
}

async function mount(player: YtPlayer | null) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const back = vi.fn();
  let opts: PlayerOpts | null = null;
  const create = vi.fn(async (_h: HTMLElement, _id: string, o: PlayerOpts) => { opts = o; return player; });
  const stop = mountYoutubeWatch(host, ID, { create, back });
  await Promise.resolve();
  await Promise.resolve();
  const root = host.querySelector<HTMLElement>('.ch-lp');
  if (!root) throw new Error('lecteur absent');
  const click = (act: string): void => { root.querySelector<HTMLElement>('[data-yt="' + act + '"]')?.click(); };
  const key = (k: string, target: EventTarget = document.body): void => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  };
  return { host, root, back, create, stop, click, key, opts: () => opts as PlayerOpts | null };
}

beforeEach(() => {
  localStorage.clear();
  resetSeenForTests();
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  document.body.textContent = '';
});

describe('lecteur YouTube habillé comme le lecteur des films', () => {
  it('reprend la disposition lp-* : retour en haut, barre de lecture en bas', () => {
    const html = watchHTML(ID, { t: 'Titre <b>', c: '' });
    expect(html).toContain('lp-top');
    expect(html).toContain('lp-bottom');
    expect(html).toContain('data-yt="back"');
    expect(html).toContain('Titre &lt;b&gt;');
    expect(html).toContain('youtube.com/watch?v=' + ID);
  });

  it('focus à l’ouverture : Retour au bureau, Lecture / pause en TV (OK met en pause)', async () => {
    const desk = await mount(null);
    expect(document.activeElement?.getAttribute('data-yt')).toBe('back');
    desk.stop();
    document.documentElement.dataset.device = 'tv';
    try {
      const tv = await mount(null);
      expect(document.activeElement?.getAttribute('data-role')).toBe('play');
      expect(tv.root.classList.contains('ch-yt')).toBe(true);
      tv.stop();
    } finally {
      delete document.documentElement.dataset.device;
    }
  });

  it('crée le lecteur sans contrôles YouTube, à la position de reprise', async () => {
    const m = await mount(fakePlayer());
    const o = m.opts();
    expect(m.create).toHaveBeenCalledOnce();
    expect(o?.vars.controls).toBe(0);
    expect(o?.vars.start).toBe(0);
    expect(o?.vars.cc_load_policy).toBe(0);
    m.stop();
  });

  it('lit le titre, peint la barre et enregistre la reprise', async () => {
    const p = fakePlayer();
    const m = await mount(p);
    m.opts()?.onReady(p);
    expect(m.root.querySelector('[data-ch-title]')?.textContent).toBe('Une vidéo');
    expect(m.root.querySelector('[data-yt-time]')?.textContent).toBe('1:40 / 10:00');
    expect(m.root.querySelector<HTMLElement>('.lp-buf')?.style.width).toBe('50%');
    expect(videoResumeList()[0]).toMatchObject({ id: ID, t: 'Une vidéo', c: 'Science', pos: 100 });
    m.stop();
    expect(p.destroy).toHaveBeenCalled();
  });

  it('boutons : lecture, saut de 10 s, son, sous-titres, retour', async () => {
    const p = fakePlayer();
    const m = await mount(p);
    m.opts()?.onReady(p);
    m.click('toggle');
    expect(p.playVideo).toHaveBeenCalled();
    m.opts()?.onState(1);
    expect(m.root.classList.contains('is-paused')).toBe(false);
    m.click('toggle');
    expect(p.pauseVideo).toHaveBeenCalled();
    m.opts()?.onState(2);
    expect(m.root.classList.contains('is-paused')).toBe(true);
    m.click('fwd10');
    expect(p.t).toBe(110);
    m.click('back10');
    expect(p.t).toBe(100);
    m.click('mute');
    expect(p.mute).toHaveBeenCalled();
    vi.advanceTimersByTime(60);
    expect(m.root.querySelector<HTMLInputElement>('.lp-vslider')?.value).toBe('0');
    m.click('mute');
    expect(p.unMute).toHaveBeenCalled();
    m.click('cc');
    expect(p.loadModule).toHaveBeenCalledWith('captions');
    expect(ccPref()).toBe(true);
    m.click('cc');
    expect(p.unloadModule).toHaveBeenCalledWith('captions');
    expect(ccPref()).toBe(false);
    m.click('full');
    m.click('back');
    expect(m.back).toHaveBeenCalled();
    m.stop();
  });

  it('volume au curseur, clic sur la barre et clavier', async () => {
    const p = fakePlayer();
    const m = await mount(p);
    m.opts()?.onReady(p);
    const sl = m.root.querySelector<HTMLInputElement>('.lp-vslider');
    if (!sl) throw new Error('curseur absent');
    sl.value = '0';
    sl.dispatchEvent(new Event('input', { bubbles: true }));
    expect(p.setVolume).toHaveBeenCalledWith(0);
    expect(p.mute).toHaveBeenCalled();
    sl.value = '40';
    sl.dispatchEvent(new Event('input', { bubbles: true }));
    expect(p.unMute).toHaveBeenCalled();
    const track = m.root.querySelector<HTMLElement>('.lp-track');
    if (!track) throw new Error('barre absente');
    track.getBoundingClientRect = () => ({ left: 0, width: 200, top: 0, height: 4, right: 200, bottom: 4, x: 0, y: 0, toJSON: () => ({}) });
    track.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 100 }));
    expect(p.t).toBe(300);
    m.key('l');
    expect(p.t).toBe(310);
    m.key('ArrowLeft');
    expect(p.t).toBe(300);
    m.key('k');
    expect(p.playVideo).toHaveBeenCalled();
    m.key('m');
    m.key('c');
    expect(p.loadModule).toHaveBeenCalled();
    const input = document.createElement('input');
    document.body.appendChild(input);
    m.key('k', input);
    expect(p.pauseVideo).not.toHaveBeenCalled();
    m.key('Escape');
    expect(m.back).toHaveBeenCalled();
    m.stop();
  });

  it('vidéo finie : quitte « Reprendre la lecture »', async () => {
    const p = fakePlayer();
    const m = await mount(p);
    m.opts()?.onReady(p);
    expect(videoResumeList()).toHaveLength(1);
    expect(isVideoSeen(ID)).toBe(false);
    m.opts()?.onEnd();
    expect(videoResumeList()).toHaveLength(0);
    expect(isVideoSeen(ID)).toBe(true);
    p.t = 0;
    m.stop();
  });

  it('regardée à 90 % : cochée « Vu » sans attendre la fin', async () => {
    const p = fakePlayer();
    p.t = 545;
    const m = await mount(p);
    m.opts()?.onReady(p);
    m.stop();
    await Promise.resolve();
    expect(isVideoSeen(ID)).toBe(true);
  });

  it('API indisponible : lecteur intégré simple', async () => {
    const m = await mount(null);
    expect(m.root.classList.contains('is-fallback')).toBe(true);
    m.click('toggle');
    m.stop();
  });

  it('lecteur arrivé après la fermeture : détruit aussitôt', async () => {
    const p = fakePlayer();
    const host = document.createElement('div');
    let resolve: (x: YtPlayer) => void = () => undefined;
    const stop = mountYoutubeWatch(host, ID, { create: () => new Promise((r) => { resolve = r; }), back: vi.fn() });
    stop();
    resolve(p);
    await Promise.resolve();
    await Promise.resolve();
    expect(p.destroy).toHaveBeenCalled();
  });
});
