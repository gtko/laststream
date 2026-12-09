/* Moteur AVPlayer (libmedia) du lecteur web : chargement, état, commandes, pistes audio et image extraite. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (...a: unknown[]) => void;
const made = vi.hoisted(() => ({ list: [] as Array<Record<string, unknown>> }));
vi.mock('@libmedia/avplayer', () => {
  class FakePlayer {
    handlers = new Map<string, Handler>();
    calls: string[] = [];
    constructor(public opts: unknown) { made.list.push(this as unknown as Record<string, unknown>); }
    on(ev: string, fn: Handler) { this.handlers.set(ev, fn); return this; }
    fire(ev: string, ...a: unknown[]) { this.handlers.get(ev)?.(...a); }
    async load(url: string, o: unknown) { this.calls.push('load:' + url + ':' + JSON.stringify(o ?? null)); }
    async play() { this.calls.push('play'); }
    async pause() { this.calls.push('pause'); }
    async seek(t: bigint) { this.calls.push('seek:' + t); }
    async destroy() { this.calls.push('destroy'); }
    async selectAudio(id: number) { this.calls.push('audio:' + id); }
    getDuration() { return 120000n; }
    getSelectedAudioStreamId() { return 2; }
    setVolume(v: number) { this.calls.push('vol:' + v); }
    setPlaybackRate(r: number) { this.calls.push('rate:' + r); }
    getFormatContext() {
      return { streams: [
        { id: 1, codecpar: { codecType: 0 } },
        { id: 2, codecpar: { codecType: 1, chLayout: { nbChannels: 6 } }, metadata: { language: 'fre', title: 'VF' } },
        { id: 3, codecpar: { codecType: 1 } },
      ] };
    }
  }
  return { default: FakePlayer };
});

const { AvEngine } = await import('../src/player/avEngine');

const last = () => made.list[made.list.length - 1] as unknown as { calls: string[]; fire: (ev: string, ...a: unknown[]) => void };

beforeEach(() => { made.list = []; document.body.replaceChildren(); });
afterEach(() => { vi.unstubAllGlobals(); });

function engine() {
  const video = document.createElement('video');
  document.body.append(video);
  return new AvEngine(video);
}

describe('moteur AVPlayer', () => {
  it('charge la source avec le conteneur reconnu, reprend à la position et relaie les évènements', async () => {
    const body = { getReader: () => ({ read: async () => ({ value: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]) }), cancel: async () => undefined }) };
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, body })));
    const e = engine();
    expect(e.kind).toBe('av');
    const seen: string[] = [];
    e.on('ready', () => seen.push('ready')).on('ended', () => seen.push('ended')).on('error', (err: Error) => seen.push(err.message)).on('tracks', () => seen.push('tracks'));
    await e.load({ url: 'https://cdn.example/film', startAt: 30 });
    const pl = last();
    expect(pl.calls).toEqual(['load:https://cdn.example/film:{"ext":"mkv"}', 'vol:1', 'seek:30000', 'play']);
    expect(e.state()).toMatchObject({ duration: 120, paused: false });
    expect(seen).toContain('ready');
    pl.fire('time', 45000n);
    expect(e.state().time).toBe(45);
    pl.fire('paused');
    expect(e.state().paused).toBe(true);
    pl.fire('played');
    pl.fire('seeking');
    expect(e.state().seeking).toBe(true);
    pl.fire('seeked');
    pl.fire('loading');
    expect(e.state().buffering).toBe(true);
    pl.fire('firstVideoRendered');
    pl.fire('changed');
    pl.fire('error', { message: 'boom' });
    pl.fire('ended');
    expect(seen).toEqual(expect.arrayContaining(['av:boom', 'ended']));
    expect(e.state().ended).toBe(true);
  });

  it('sans réponse du serveur : chargement sans conteneur imposé ; source remplacée : évènements de l’ancienne ignorés', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    const e = engine();
    await e.load({ url: 'https://cdn.example/a' });
    const first = last();
    expect(first.calls[0]).toBe('load:https://cdn.example/a:null');
    await e.load({ url: 'blob:local' });
    expect(first.calls).toContain('destroy');
    first.fire('time', 99000n);
    expect(e.state().time).toBe(0);
    e.destroy();
  });

  it('commandes de lecture, volume, vitesse et pistes audio', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })));
    const e = engine();
    expect(e.setAudioTrack('2')).toBe(false);
    await e.play();
    await e.load({ url: 'https://cdn.example/b' });
    const pl = last();
    e.pause();
    e.seek(-4);
    expect(e.state().time).toBe(0);
    e.setVolume(2);
    e.setMuted(true);
    e.setRate(1.5);
    expect(e.state()).toMatchObject({ volume: 1, muted: true, rate: 1.5 });
    await e.play();
    expect(pl.calls).toEqual(expect.arrayContaining(['pause', 'seek:0', 'vol:0', 'rate:1.5']));
    const tracks = e.audioTracks();
    expect(tracks.map((t) => t.id)).toEqual(['2', '3']);
    expect(tracks[0]).toMatchObject({ channels: 6, selected: true });
    expect(e.setAudioTrack('3')).toBe(true);
    expect(pl.calls).toContain('audio:3');
    expect([e.subtitleTracks(), e.nativeCues(), e.supportsSecondary(), e.supportsPip(), e.nightState()]).toEqual([[], [], false, false, 'unavailable']);
    e.setSubtitleTrack();
    await expect(e.setNight()).resolves.toBe('unavailable');
    await expect(e.togglePip()).resolves.toBeUndefined();
  });

  it('image extraite : refusée tant que rien n’est rendu, sinon réduite à la largeur demandée', async () => {
    const e = engine();
    await expect(e.grabFrame()).rejects.toThrow('no-frame');
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    e.box.append(canvas);
    expect(e.surface()).toBe(canvas);
    const data = new Uint8ClampedArray(4);
    const ctx = { drawImage: vi.fn(), getImageData: () => ({ data }) };
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => ctx) as unknown as typeof orig;
    try {
      await expect(e.grabFrame(100)).resolves.toEqual({ width: 100, height: 50, rgba: data });
      HTMLCanvasElement.prototype.getContext = (() => null) as unknown as typeof orig;
      await expect(e.grabFrame(100)).rejects.toThrow('no-canvas');
    } finally {
      HTMLCanvasElement.prototype.getContext = orig;
    }
  });
});
