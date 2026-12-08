import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSettings } from '../src/data/config';
import { previewSources, setHlsLoaderForTests, START_MS, startLivePreview, stopLivePreview } from '../src/ui/tvLivePreview';

type Cb = (ev: string, data?: { fatal?: boolean }) => void;
const made: FakeHls[] = [];
class FakeHls {
  static supported = true;
  static Events = { ERROR: 'err', MANIFEST_PARSED: 'parsed' };
  static isSupported(): boolean { return FakeHls.supported; }
  handlers: Record<string, Cb> = {};
  src = '';
  destroyed = false;
  constructor(readonly cfg: Record<string, unknown>) { made.push(this); }
  on(ev: string, cb: Cb): void { this.handlers[ev] = cb; }
  loadSource(url: string): void { this.src = url; }
  attachMedia(): void { /* rien */ }
  destroy(): void { this.destroyed = true; }
}
const flush = async (): Promise<void> => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

beforeEach(() => {
  made.length = 0;
  FakeHls.supported = true;
  localStorage.clear();
  setHlsLoaderForTests(() => Promise.resolve(FakeHls));
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  stopLivePreview();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.textContent = '';
});

describe('sources de l’aperçu', () => {
  it('garde les flux https directs et signés, 3 au plus', () => {
    saveSettings({ base: 'https://app.laststream.app', config: 'cfg', mode: 'public' });
    expect(previewSources(null)).toEqual([]);
    expect(previewSources({ url: 'https://a/x.m3u8', boxOnly: true })).toEqual([]);
    const srcs = previewSources({
      url: 'http://plain/x.m3u8',
      alternatives: [{ url: 'https://b/x.m3u8' }, { url: 'https://c/x.m3u8', direct: false }, { url: 'http://d/x.m3u8', sig: 'abc' }, { url: 'https://e/x.m3u8' }, { url: 'https://f/x.m3u8' }],
    });
    expect(srcs).toHaveLength(3);
    expect(srcs[0]).toBe('https://b/x.m3u8');
    expect(srcs[1]).toContain('tv/hls');
    expect(srcs[2]).toBe('https://e/x.m3u8');
  });
});

describe('aperçu vivant de la chaîne à la une', () => {
  it('lit le flux avec hls.js, passe à la source suivante en cas d’erreur', async () => {
    const box = document.createElement('div');
    document.body.appendChild(box);
    startLivePreview(box, 'ch1', { url: 'https://a/x.m3u8', alternatives: [{ url: 'https://b/x.m3u8' }] });
    const video = box.querySelector('video');
    expect(video?.muted).toBe(true);
    await flush();
    expect(made[0]?.src).toBe('https://a/x.m3u8');
    made[0]?.handlers.parsed?.('parsed');
    made[0]?.handlers.err?.('err', { fatal: false });
    expect(made).toHaveLength(1);
    made[0]?.handlers.err?.('err', { fatal: true });
    expect(made[0]?.destroyed).toBe(true);
    await flush();
    expect(made[1]?.src).toBe('https://b/x.m3u8');
    video?.dispatchEvent(new Event('playing'));
    expect(video?.classList.contains('is-on')).toBe(true);
    expect(box.classList.contains('is-playing')).toBe(true);
  });

  it('même chaîne : la vidéo est déplacée sans recharger', async () => {
    const a = document.createElement('div');
    const b = document.createElement('div');
    startLivePreview(a, 'ch1', { url: 'https://a/x.m3u8' });
    await flush();
    const video = a.querySelector('video');
    video?.dispatchEvent(new Event('playing'));
    startLivePreview(b, 'ch1', { url: 'https://a/x.m3u8' });
    expect(b.querySelector('video')).toBe(video);
    expect(b.classList.contains('is-playing')).toBe(true);
    expect(made).toHaveLength(1);
  });

  it('trop lent ou rien de lisible : l’aperçu s’efface', async () => {
    const box = document.createElement('div');
    startLivePreview(box, 'ch2', { url: 'https://a/x.m3u8' });
    await flush();
    vi.advanceTimersByTime(START_MS + 1);
    expect(box.querySelector('video')).toBeNull();
  });

  it('mp4 lu directement, erreur du lecteur : source suivante', () => {
    const box = document.createElement('div');
    startLivePreview(box, 'ch3', { url: 'https://a/x.mp4' });
    const video = box.querySelector('video');
    expect(video?.getAttribute('src')).toBe('https://a/x.mp4');
    video?.dispatchEvent(new Event('error'));
    expect(box.querySelector('video')).toBeNull();
  });

  it('sans hls.js : lecteur natif si possible, sinon rien', async () => {
    FakeHls.supported = false;
    const can = vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe');
    const box = document.createElement('div');
    startLivePreview(box, 'ch4', { url: 'https://a/x.m3u8' });
    await flush();
    expect(box.querySelector('video')?.getAttribute('src')).toBe('https://a/x.m3u8');
    can.mockReturnValue('');
    startLivePreview(box, 'ch5', { url: 'https://a/y.m3u8' });
    await flush();
    expect(box.querySelector('video')).toBeNull();
  });

  it('chargement de hls.js en échec ou fonds coupés : pas d’aperçu', async () => {
    setHlsLoaderForTests(() => Promise.reject(new Error('hors ligne')));
    const box = document.createElement('div');
    startLivePreview(box, 'ch6', { url: 'https://a/x.m3u8' });
    await flush();
    expect(box.querySelector('video')).toBeNull();
    localStorage.setItem('laststream.ambient', '0');
    startLivePreview(box, 'ch7', { url: 'https://a/x.m3u8' });
    expect(box.querySelector('video')).toBeNull();
    localStorage.clear();
    startLivePreview(box, 'ch8', { url: 'http://a/x.m3u8' });
    expect(box.querySelector('video')).toBeNull();
  });

  it('pause hors de l’écran, reprise au retour', () => {
    let cb: IntersectionObserverCallback = () => undefined;
    const disconnect = vi.fn();
    vi.stubGlobal('IntersectionObserver', class { constructor(fn: IntersectionObserverCallback) { cb = fn; } observe(): void { /* rien */ } disconnect = disconnect; });
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    const box = document.createElement('div');
    startLivePreview(box, 'ch9', { url: 'https://a/x.mp4' });
    cb([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver);
    expect(pause).toHaveBeenCalled();
    cb([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    cb([], {} as IntersectionObserver);
    stopLivePreview();
    expect(disconnect).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
