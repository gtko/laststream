/* Chapitres automatiques côté session : images de la vidéo, sous-titres, découpage, mémoire locale et saut de scène. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tracks = vi.hoisted(() => ({ list: [] as Array<{ url: string; lang: string }> }));
vi.mock('../src/player/sessionTracks', () => ({ allSubtitleTracks: () => tracks.list }));
const shell = vi.hoisted(() => ({ frames: true }));
vi.mock('../src/player/shell', async (orig) => ({ ...(await orig<typeof import('../src/player/shell')>()), shellHasFrames: () => shell.frames }));
const grab = vi.hoisted(() => vi.fn(async () => ({ width: 32, height: 18, rgba: new Uint8ClampedArray(32 * 18 * 4) })));
vi.mock('../src/player/mpvFrame', () => ({ grabMpvFrame: grab }));

const { S } = await import('../src/player/sessionState');
const { chapterLabel, clear, flush, jump, tick } = await import('../src/player/sessionChapters');
import type { PlayerSession, PlayerUI } from '../src/player/sessionTypes';

const ui = { setChapters: vi.fn(), toast: vi.fn(), video: null as HTMLVideoElement | null };
const VTT = 'WEBVTT\n\n00:00:10.000 --> 00:00:12.000\nBonjour.\n\n00:05:00.000 --> 00:05:02.000\nAu revoir.\n';

function session(kind: string, over: Record<string, unknown> = {}): PlayerSession {
  return {
    view: { index: 0, filename: 'film.mkv', sizeBytes: 1000 }, mediaUrl: 'https://cdn.example/film.mkv', meta: { title: 'Film' },
    engine: { kind, state: () => ({ time: 100, duration: 600 }), seek: vi.fn(), ipc: {}, surface: () => null },
    segments: [{ kind: 'intro', start: 0, end: 60 }], fileChapters: [], subs: null,
    ...over,
  } as unknown as PlayerSession;
}
const st = (time: number, extra: Record<string, unknown> = {}) => ({ time, duration: 600, paused: false, seeking: false, buffering: false, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  tracks.list = [];
  shell.frames = true;
  ui.video = null;
  S.ui = ui as unknown as PlayerUI;
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('chapitres automatiques', () => {
  it('libellés : titre du fichier, type de repère, sinon numéro de scène', () => {
    expect(chapterLabel({ start: 0, end: 1, kind: 'scene', title: 'Prologue' })).toBe('Prologue');
    expect(chapterLabel({ start: 0, end: 1, kind: 'intro' })).toBe('Intro');
    expect(chapterLabel({ start: 0, end: 1, kind: 'scene', n: 4 })).toContain('4');
  });

  it('découpe avec les sous-titres affichés et les repères, puis saute de scène en scène', () => {
    const p = session('native', { subs: { native: false, cues: [{ start: 10, end: 12, text: 'Bonjour.' }, { start: 300, end: 302, text: 'Au revoir.' }], offset: 0, shift: 0, rate: 1 } });
    tick(p, st(100));
    expect(ui.setChapters).toHaveBeenCalled();
    const chapters = ui.setChapters.mock.calls[0]![0] as Array<{ label: string }>;
    expect(chapters[0]!.label).toBe('Intro');
    expect(jump(p, 1)).toBe(true);
    expect((p.engine as unknown as { seek: ReturnType<typeof vi.fn> }).seek).toHaveBeenCalled();
    expect(ui.toast).toHaveBeenCalled();
    expect(jump(p, -1)).toBe(true);
    expect(jump(null, 1)).toBe(false);
    clear(p);
    expect(ui.setChapters).toHaveBeenLastCalledWith([]);
    expect(jump(p, 1)).toBe(false);
  });

  it('sans sous-titre affiché : lit une piste en silence dans la langue de l’interface', async () => {
    tracks.list = [{ url: 'https://subs.example/en.vtt', lang: 'en' }, { url: 'https://subs.example/fr.vtt', lang: 'fr' }, { url: 'file:x', lang: 'de' }];
    const fetch = vi.fn(async () => ({ ok: true, text: async () => VTT }));
    vi.stubGlobal('fetch', fetch);
    const p = session('native');
    tick(p, st(100));
    expect(fetch).toHaveBeenCalledWith('https://subs.example/fr.vtt');
    await vi.waitFor(() => expect((p as unknown as { chap: { silentTrack: unknown[] } }).chap.silentTrack).toHaveLength(2));
    tick(p, st(101));
  });

  it('lecteur du navigateur : une petite image par relevé ; image illisible : on n’insiste pas', () => {
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 4 });
    Object.defineProperty(video, 'videoWidth', { value: 1920 });
    ui.video = video;
    const data = new Uint8ClampedArray(32 * 18 * 4);
    const ctx = { drawImage: vi.fn(), getImageData: vi.fn(() => ({ data })) };
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => ctx) as unknown as typeof orig;
    try {
      const p = session('html');
      tick(p, st(100));
      tick(p, st(101));
      tick(p, st(102, { seeking: true }));
      expect(ctx.drawImage).toHaveBeenCalledTimes(2);
      ctx.getImageData.mockImplementation(() => { throw new Error('SecurityError'); });
      tick(p, st(103));
      tick(p, st(104));
      expect(ctx.drawImage).toHaveBeenCalledTimes(3);
      const q = session('html');
      HTMLCanvasElement.prototype.getContext = (() => null) as unknown as typeof orig;
      q.mediaUrl = 'https://cdn.example/autre.mkv';
      tick(q, st(10));
    } finally {
      HTMLCanvasElement.prototype.getContext = orig;
    }
  });

  it('mpv de la coque : image toutes les deux secondes au plus ; mémorisé à la fermeture', async () => {
    const p = session('mpv', { view: { index: 0 } });
    tick(p, st(100));
    await vi.waitFor(() => expect(grab).toHaveBeenCalledTimes(1));
    tick(p, st(101));
    expect(grab).toHaveBeenCalledTimes(1);
    const c = (p as unknown as { chap: { unsaved: boolean; cuts: unknown[]; ranges: unknown[]; key: string } }).chap;
    c.unsaved = true;
    c.ranges = [[0, 10]];
    flush(p);
    expect(localStorage.getItem('laststream.chapters.v1')).toContain(c.key);
    shell.frames = false;
    const q = session('mpv', { mediaUrl: 'https://cdn.example/b.mkv', view: { index: 0, filename: 'b.mkv' } });
    tick(q, st(5));
    expect(grab).toHaveBeenCalledTimes(1);
    tick(session('mpv'), { time: 0, duration: 0 });
  });

  it('appareil modeste : pas de capture mpv, les sous-titres seuls servent', () => {
    document.documentElement.dataset.tvLite = '1';
    try {
      const before = grab.mock.calls.length;
      tick(session('mpv', { mediaUrl: 'https://cdn.example/lite.mkv', view: { index: 0, filename: 'lite.mkv' } }), st(50));
      expect(grab.mock.calls.length).toBe(before);
    } finally {
      delete document.documentElement.dataset.tvLite;
    }
  });

  it('garde au plus 40 fichiers en mémoire locale', () => {
    localStorage.setItem('laststream.chapters.v1', JSON.stringify(Array.from({ length: 40 }, (_, i) => 'k' + i)));
    localStorage.setItem('laststream.chapters.v1.k0', 'x');
    const p = session('native');
    tick(p, st(100));
    const c = (p as unknown as { chap: { unsaved: boolean; ranges: unknown[] } }).chap;
    c.unsaved = true;
    c.ranges = [[0, 10]];
    flush(p);
    expect(localStorage.getItem('laststream.chapters.v1.k0')).toBeNull();
    localStorage.setItem('laststream.chapters.v1', '{oops');
    c.unsaved = true;
    flush(p);
    expect(JSON.parse(localStorage.getItem('laststream.chapters.v1') as string)).toHaveLength(1);
  });
});
