// Lecture d'une scène culte dans la fenêtre (#/scenes) : choix d'une copie 1080p légère lisible ici, lien préparé, <video>
// calé sur la scène et mis en pause à la fin ; échecs signalés. Chargement des sources et lien simulés.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SourceView } from '../src/sources/info';
import { pickLightSource, previewDeps, resetPreviewCache, startScenePreview } from '../src/ui/scenePreview';

type V = SourceView & { web?: string };
const view = (o: Partial<V>): V => ({ playable: true, status: 'cached', resolution: '1080p', codec: '', filename: '', sizeBytes: 2e9, web: 'direct', ...o } as V);
const REQ = { type: 'movie' as const, id: '98', name: 'Gladiator', key: 'movie:98', imdb: 'tt0172495' };
const orig = { ...previewDeps };
afterEach(() => { Object.assign(previewDeps, orig); document.body.innerHTML = ''; vi.useRealTimers(); resetPreviewCache(); });

describe('choix de la copie', () => {
  it('langue principale du profil d’abord (VF seule, puis multi), même plus lourde', () => {
    const info = (languages: string[], languageFallback = false) => ({ languages, languageFallback }) as unknown as V['info'];
    const vo = view({ filename: 'vo', sizeBytes: 1e9, info: info(['en']) });
    const multi = view({ filename: 'multi', sizeBytes: 2e9, info: info(['multi']) });
    const vf = view({ filename: 'vf', sizeBytes: 5e9, info: info(['fr']) });
    const fallback = view({ filename: 'repli', sizeBytes: 1e9, info: info(['fr'], true) });
    expect(pickLightSource([vo, multi, vf, fallback], 'fr')?.filename).toBe('vf');
    expect(pickLightSource([vo, multi, fallback], 'fr')?.filename).toBe('multi');
    expect(pickLightSource([vo, multi], 'en')?.filename).toBe('vo');
    // La langue passe avant la légèreté.
    expect(pickLightSource([vo, view({ filename: 'vf-hevc', info: info(['fr']), codec: 'hevc' })], 'fr')?.filename).toBe('vf-hevc');
  });

  it('1080p légère lisible ici d’abord ; à défaut toute copie prête (HEVC, à convertir) ; jamais non lisible ou hors cache', () => {
    const heavy = view({ filename: 'heavy', sizeBytes: 30e9 });
    const light = view({ filename: 'light', sizeBytes: 3e9 });
    const lighter720 = view({ filename: '720', resolution: '720p', sizeBytes: 1e9 });
    const hevc = view({ filename: 'x265', sizeBytes: 1e9 });
    const convert = view({ filename: 'conv', web: 'convert', sizeBytes: 1e9 });
    const uncached = view({ filename: 'unc', status: 'uncached', sizeBytes: 1e9 });
    const notPlayable = view({ filename: 'np', playable: false, sizeBytes: 1e9 });
    expect(pickLightSource([heavy, hevc, convert, uncached, notPlayable, lighter720, light])?.filename).toBe('light');
    expect(pickLightSource([heavy, lighter720])?.filename).toBe('heavy');
    expect(pickLightSource([lighter720, view({ filename: 'unknown-web', web: 'unknown', sizeBytes: 1e8 })])?.filename).toBe('720');
    // Plus de copie légère : n'importe quelle copie prête que le plein écran lirait (son à convertir d'abord écarté).
    expect(pickLightSource([convert, hevc])?.filename).toBe('x265');
    expect(pickLightSource([convert])?.filename).toBe('conv');
    expect(pickLightSource([uncached, notPlayable])).toBeNull();
  });
});

function setup(views: V[], link: () => Promise<string>, pending: string[] = []) {
  previewDeps.load = async () => ({ imdb: 'tt0172495', views, pending });
  previewDeps.poll = async (_r, cur) => ({ ...cur, pending: [] });
  previewDeps.readable = async (v) => v;
  previewDeps.lang = async () => 'fr';
  previewDeps.link = link;
  const host = document.createElement('div');
  document.body.append(host);
  const ev = { playing: vi.fn(), end: vi.fn(), fail: vi.fn() };
  const h = startScenePreview(host, { request: REQ, start: 100, stop: 160, onPlaying: ev.playing, onEnd: ev.end, onFail: ev.fail });
  return { host, ev, h };
}

describe('lecture dans la fenêtre', () => {
  it('lien de la copie choisie dans un <video> calé sur la scène, pause à la fin', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    const { host, ev, h } = setup([view({ filename: 'light' })], async () => 'https://cdn.test/light.mp4');
    await vi.waitFor(() => expect(host.querySelector('video')).not.toBeNull());
    const v = host.querySelector('video') as HTMLVideoElement;
    expect(v.getAttribute('src')).toBe('https://cdn.test/light.mp4');
    expect(h.video()).toBe(v);
    v.dispatchEvent(new Event('loadedmetadata'));
    expect(v.currentTime).toBe(100);
    v.dispatchEvent(new Event('playing'));
    expect(ev.playing).toHaveBeenCalled();
    expect(h.position()).toBe(100);
    v.currentTime = 161;
    v.dispatchEvent(new Event('timeupdate'));
    expect(ev.end).toHaveBeenCalledTimes(1);
    expect(pause).toHaveBeenCalled();
    expect(play).toHaveBeenCalled();
    h.stop();
    expect(host.querySelector('video')).toBeNull();
    expect(h.position()).toBeNull();
    expect(ev.fail).not.toHaveBeenCalled();
  });

  it('son refusé par le navigateur : relance en muet', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValueOnce(new Error('NotAllowedError')).mockResolvedValue(undefined);
    const { host } = setup([view({})], async () => 'https://cdn.test/a.mp4');
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2));
    expect((host.querySelector('video') as HTMLVideoElement).muted).toBe(true);
  });

  it('aucune copie, lien impossible ou copie illisible : onFail ; sources en route : on attend la suite', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const a = setup([view({ status: 'uncached' })], async () => 'x');
    await vi.waitFor(() => expect(a.ev.fail).toHaveBeenCalledWith(expect.stringContaining('Aucune copie prête')));
    const b = setup([view({})], async () => { throw new Error('debrid'); });
    await vi.waitFor(() => expect(b.ev.fail).toHaveBeenCalledWith(expect.stringContaining('lien')));
    const c = setup([view({})], async () => 'https://cdn.test/bad.mkv');
    await vi.waitFor(() => expect(c.host.querySelector('video')).not.toBeNull());
    c.host.querySelector('video')?.dispatchEvent(new Event('error'));
    await vi.waitFor(() => expect(c.ev.fail).toHaveBeenCalledWith(expect.stringContaining('ne se lit pas')));
    vi.useFakeTimers();
    const d = setup([], async () => 'x', ['addon']);
    await vi.advanceTimersByTimeAsync(2100);
    vi.useRealTimers();
    await vi.waitFor(() => expect(d.ev.fail).toHaveBeenCalled());
  });

  it('arrêtée avant la fin de la recherche : rien n’est posé, aucun message', async () => {
    const { host, ev, h } = setup([view({})], async () => 'https://cdn.test/a.mp4');
    h.stop();
    await new Promise((r) => setTimeout(r, 20));
    expect(host.querySelector('video')).toBeNull();
    expect(ev.fail).not.toHaveBeenCalled();
  });
});

describe('son de la scène', () => {
  it('copie sans son décodé (AC-3 / DTS dans Chromium) : on passe à la suivante', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    const links = ['https://cdn.test/ac3.mkv', 'https://cdn.test/aac.mp4'];
    const { host, ev, h } = setup([view({ filename: 'ac3', sizeBytes: 1e9 }), view({ filename: 'aac', sizeBytes: 2e9 })], async () => links.shift() ?? '');
    await vi.waitFor(() => expect(host.querySelector('video')).not.toBeNull());
    const first = host.querySelector('video') as HTMLVideoElement & { webkitAudioDecodedByteCount?: number };
    Object.defineProperty(first, 'webkitAudioDecodedByteCount', { value: 0 });
    first.dispatchEvent(new Event('playing'));
    first.currentTime = 102;
    first.dispatchEvent(new Event('timeupdate'));
    await vi.waitFor(() => expect(h.video()?.getAttribute('src')).toBe('https://cdn.test/aac.mp4'));
    const second = h.video() as HTMLVideoElement;
    Object.defineProperty(second, 'webkitAudioDecodedByteCount', { value: 4096 });
    second.dispatchEvent(new Event('playing'));
    second.currentTime = 102;
    second.dispatchEvent(new Event('timeupdate'));
    expect(ev.playing).toHaveBeenCalledTimes(1);
    expect(ev.fail).not.toHaveBeenCalled();
    expect(host.querySelectorAll('video')).toHaveLength(1);
    h.stop();
  });

  it('aucune copie avec du son : message clair vers le plein écran', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    const { host, ev } = setup([view({ filename: 'dts' })], async () => 'https://cdn.test/dts.mkv');
    await vi.waitFor(() => expect(host.querySelector('video')).not.toBeNull());
    const v = host.querySelector('video') as HTMLVideoElement;
    Object.defineProperty(v, 'webkitAudioDecodedByteCount', { value: 0 });
    v.dispatchEvent(new Event('playing'));
    v.currentTime = 102;
    v.dispatchEvent(new Event('timeupdate'));
    await vi.waitFor(() => expect(ev.fail).toHaveBeenCalledWith(expect.stringMatching(/sans son/)));
    expect(host.querySelector('video')).toBeNull();
  });
});

describe('moment inconnu : réplique cherchée dans la copie', () => {
  const FIND = { imdb: 'tt0172495', lines: ['Are you not entertained?'], before: 25, after: 35 };
  function start(views: V[], locate: (v: SourceView) => number | null, extra: Record<string, unknown> = {}) {
    previewDeps.load = async () => ({ imdb: 'tt0172495', views, pending: [] });
    previewDeps.readable = async (v) => v;
    previewDeps.link = async (v) => 'https://cdn.test/' + v.filename + '.mp4';
    previewDeps.locate = async (q) => locate(q.view);
    const host = document.createElement('div');
    document.body.append(host);
    const ev = { playing: vi.fn(), end: vi.fn(), fail: vi.fn(), located: vi.fn() };
    startScenePreview(host, { request: REQ, start: null, stop: null, find: FIND, onPlaying: ev.playing, onEnd: ev.end, onFail: ev.fail, onLocated: ev.located, ...extra });
    return { host, ev };
  }

  it('retrouvée dans la seconde copie : moment annoncé, lecture calée sur elle', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const { host, ev } = start([view({ filename: 'a', sizeBytes: 1e9 }), view({ filename: 'b', sizeBytes: 2e9 })], (v) => (v.filename === 'b' ? 3000 : null));
    await vi.waitFor(() => expect(host.querySelector('video')).not.toBeNull());
    const v = host.querySelector('video') as HTMLVideoElement;
    expect(v.getAttribute('src')).toBe('https://cdn.test/b.mp4');
    expect(ev.located).toHaveBeenCalledWith(3000);
    v.dispatchEvent(new Event('loadedmetadata'));
    expect(v.currentTime).toBe(2975);
  });

  it('introuvable dans toutes les copies : message, pas de lecture', async () => {
    const { host, ev } = start([view({ filename: 'a' })], () => null);
    await vi.waitFor(() => expect(ev.fail).toHaveBeenCalledWith(expect.stringContaining('Réplique introuvable')));
    expect(host.querySelector('video')).toBeNull();
  });

  it('aperçu muet puis fenêtre de la même scène : la copie déjà lue repart aussitôt, sans recherche', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const first = start([view({ filename: 'a' })], () => 3000, { muted: true });
    await vi.waitFor(() => expect(first.host.querySelector('video')).not.toBeNull());
    const v = first.host.querySelector('video') as HTMLVideoElement;
    expect(v.muted).toBe(true);
    v.dispatchEvent(new Event('loadedmetadata'));
    v.currentTime = 2977;
    v.dispatchEvent(new Event('timeupdate'));
    await new Promise((r) => setTimeout(r, 0));
    const load = vi.fn(async () => ({ imdb: 'tt0172495', views: [], pending: [] }));
    const second = start([], () => null);
    previewDeps.load = load;
    await vi.waitFor(() => expect(second.host.querySelector('video')).not.toBeNull());
    expect(second.host.querySelector('video')?.getAttribute('src')).toBe('https://cdn.test/a.mp4');
    expect(second.ev.located).toHaveBeenCalledWith(3000);
    expect(load).not.toHaveBeenCalled();
  });
});

describe('moment connu : recalé sur la copie qui joue', () => {
  const FIND = { imdb: 'tt0172495', lines: ['Are you not entertained?'], before: 25, after: 35 };
  function play(located: number | null) {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    previewDeps.load = async () => ({ imdb: 'tt0172495', views: [view({ filename: 'a' })], pending: [] });
    previewDeps.readable = async (v) => v;
    previewDeps.lang = async () => 'fr';
    previewDeps.link = async () => 'https://cdn.test/a.mp4';
    const near = vi.fn();
    previewDeps.locate = async (q) => { near(q.near); return located; };
    const host = document.createElement('div');
    document.body.append(host);
    const end = vi.fn();
    startScenePreview(host, { request: REQ, start: 975, stop: 1035, find: FIND, onPlaying: vi.fn(), onEnd: end, onFail: vi.fn() });
    return { host, near, end };
  }
  const settle = async (v: HTMLVideoElement) => {
    Object.defineProperty(v, 'webkitAudioDecodedByteCount', { value: 4096 });
    v.dispatchEvent(new Event('loadedmetadata'));
    v.dispatchEvent(new Event('playing'));
    v.currentTime = 977;
    v.dispatchEvent(new Event('timeupdate'));
    await new Promise((r) => setTimeout(r, 0));
  };

  it('réplique 12 s plus loin dans cette copie : saut au nouveau début, nouvelle fin', async () => {
    const { host, near, end } = play(1012);
    await vi.waitFor(() => expect(host.querySelector('video')).not.toBeNull());
    const v = host.querySelector('video') as HTMLVideoElement;
    await settle(v);
    await vi.waitFor(() => expect(near).toHaveBeenCalledWith(1000));
    await vi.waitFor(() => expect(v.currentTime).toBe(987));
    v.currentTime = 1040;
    v.dispatchEvent(new Event('timeupdate'));
    expect(end).not.toHaveBeenCalled();
    v.currentTime = 1047;
    v.dispatchEvent(new Event('timeupdate'));
    expect(end).toHaveBeenCalled();
  });

  it('même moment ou rien de retrouvé : la scène ne bouge pas', async () => {
    for (const located of [1001, null]) {
      const { host, near } = play(located);
      await vi.waitFor(() => expect(host.querySelector('video')).not.toBeNull());
      const v = host.querySelector('video') as HTMLVideoElement;
      await settle(v);
      await vi.waitFor(() => expect(near).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 0));
      expect(v.currentTime).toBe(977);
      document.body.innerHTML = '';
      resetPreviewCache();
    }
  });
});

describe('fausse vidéo du débrideur', () => {
  it('durée incohérente (vidéo « plus prête », finie avant la scène) : copie suivante ; toutes fausses : message', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    const { host, ev } = setup([view({ filename: 'fake', sizeBytes: 1e9 }), view({ filename: 'real', sizeBytes: 2e9 })], async () => 'https://cdn.test/copy.mp4');
    await vi.waitFor(() => expect(host.querySelector('video')).not.toBeNull());
    const fake = host.querySelector('video') as HTMLVideoElement;
    Object.defineProperty(fake, 'duration', { value: 12, configurable: true });
    fake.dispatchEvent(new Event('loadedmetadata'));
    fake.dispatchEvent(new Event('playing'));
    expect(ev.playing).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(host.querySelector('video')).not.toBe(fake));
    const real = host.querySelector('video') as HTMLVideoElement;
    Object.defineProperty(real, 'duration', { value: 6800, configurable: true });
    real.dispatchEvent(new Event('loadedmetadata'));
    expect(real.currentTime).toBe(100);
    const only = setup([view({ filename: 'fake' })], async () => 'https://cdn.test/fake.mp4');
    await vi.waitFor(() => expect(only.host.querySelector('video')).not.toBeNull());
    const v = only.host.querySelector('video') as HTMLVideoElement;
    Object.defineProperty(v, 'duration', { value: 150, configurable: true });
    v.dispatchEvent(new Event('loadedmetadata'));
    await vi.waitFor(() => expect(only.ev.fail).toHaveBeenCalledWith(expect.stringContaining('ne sont pas le film')));
  });
});


describe('sans copie légère', () => {
  it('lance quand même une copie lourde dans la fenêtre (demande de gregoire)', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const { host, ev } = setup([view({ filename: 'Pirates.2160p.x265', web: 'convert', sizeBytes: 40e9 })], async () => 'https://cdn.test/heavy.mkv');
    await vi.waitFor(() => expect(host.querySelector('video')?.getAttribute('src')).toBe('https://cdn.test/heavy.mkv'));
    expect(ev.fail).not.toHaveBeenCalled();
  });
});

describe('préparation d’avance (enchaînement des scènes)', () => {
  function held(release = false) {
    previewDeps.load = async () => ({ imdb: 'tt0172495', views: [view({})], pending: [] });
    previewDeps.readable = async (v) => v;
    previewDeps.lang = async () => 'fr';
    previewDeps.link = async () => 'https://cdn.test/next.mp4';
    const host = document.createElement('div');
    document.body.append(host);
    const ev = { playing: vi.fn(), end: vi.fn(), fail: vi.fn(), ready: vi.fn() };
    const h = startScenePreview(host, { request: REQ, start: 100, stop: 160, hold: true, onReady: ev.ready, onPlaying: ev.playing, onEnd: ev.end, onFail: ev.fail });
    if (release) h.release();
    return { host, ev, h };
  }
  const soundOk = (v: HTMLVideoElement): void => {
    Object.defineProperty(v, 'webkitAudioDecodedByteCount', { value: 2048 });
    v.dispatchEvent(new Event('loadedmetadata'));
    v.dispatchEvent(new Event('playing'));
    v.currentTime = 102;
    v.dispatchEvent(new Event('timeupdate'));
  };

  it('lue en silence le temps de vérifier le son, puis prête au début de la scène ; release() la lance avec le son', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    const { host, ev, h } = held();
    await vi.waitFor(() => expect(host.querySelector('video')).not.toBeNull());
    const v = host.querySelector('video') as HTMLVideoElement;
    expect(v.muted).toBe(true);
    soundOk(v);
    expect(ev.ready).toHaveBeenCalledTimes(1);
    expect(ev.playing).not.toHaveBeenCalled();
    expect(pause).toHaveBeenCalled();
    expect(v.currentTime).toBe(100);
    // La fin de la scène ne compte pas tant qu'elle n'est pas lancée.
    v.currentTime = 170;
    v.dispatchEvent(new Event('timeupdate'));
    expect(ev.end).not.toHaveBeenCalled();
    v.currentTime = 100;
    play.mockClear();
    h.release();
    expect(play).toHaveBeenCalledTimes(1);
    expect(v.muted).toBe(false);
    expect(ev.playing).toHaveBeenCalledTimes(1);
    v.currentTime = 161;
    v.dispatchEvent(new Event('timeupdate'));
    expect(ev.end).toHaveBeenCalledTimes(1);
    h.stop();
  });

  it('release() avant que la copie soit choisie : lecture normale, avec le son, sans attente', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    const { host, ev, h } = held(true);
    await vi.waitFor(() => expect(host.querySelector('video')).not.toBeNull());
    const v = host.querySelector('video') as HTMLVideoElement;
    soundOk(v);
    expect(ev.ready).not.toHaveBeenCalled();
    expect(ev.playing).toHaveBeenCalledTimes(1);
    expect(v.muted).toBe(false);
    h.stop();
  });

  it('release() pendant la vérification du son : la scène repart de son début, avec le son', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    const { host, ev, h } = held();
    await vi.waitFor(() => expect(host.querySelector('video')).not.toBeNull());
    const v = host.querySelector('video') as HTMLVideoElement;
    expect(v.muted).toBe(true);
    h.release();
    soundOk(v);
    expect(ev.ready).not.toHaveBeenCalled();
    expect(ev.playing).toHaveBeenCalledTimes(1);
    expect(v.currentTime).toBe(100);
    expect(v.muted).toBe(false);
    h.stop();
  });
});
