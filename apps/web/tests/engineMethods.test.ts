// Moteurs de lecture (engines) : commandes de base, pistes audio et sous-titres du `<video>` et de hls.js, fin de lecture mpv
// en erreur, envois facultatifs au lecteur natif. Les tests de chaque moteur en situation sont ailleurs (native, desktopEngine…).
import { describe, expect, it, vi } from 'vitest';
import { HtmlEngine, MpvEngine, NativeEngine } from '../src/player/engines';

const video = () => document.createElement('video');

describe('HtmlEngine', () => {
  it('position, volume, muet et vitesse passent à l’élément', () => {
    const v = video();
    const e = new HtmlEngine(v);
    e.seek(-5);
    expect(v.currentTime).toBe(0);
    e.setVolume(2);
    expect(v.volume).toBe(1);
    e.setMuted(true);
    expect(v.muted).toBe(true);
    e.setRate(1.5);
    expect(v.playbackRate).toBe(1.5);
  });

  it('pistes audio exposées par le navigateur : liste et choix', () => {
    const v = video();
    const tracks = [{ language: 'fr', label: 'Français', enabled: true }, { language: 'en', label: 'English', enabled: false }];
    Object.defineProperty(v, 'audioTracks', { value: Object.assign(tracks, { addEventListener: vi.fn() }) });
    const e = new HtmlEngine(v);
    expect(e.audioTracks().map((t) => [t.lang, t.selected])).toEqual([['fr', true], ['en', false]]);
    expect(e.setAudioTrack('1')).toBe(true);
    expect(tracks.map((t) => t.enabled)).toEqual([false, true]);
  });

  it('pistes audio de hls.js et cues triées du sous-titre chargé', () => {
    const v = video();
    const e = new HtmlEngine(v);
    e.hls = { audioTracks: [{ lang: 'fr', name: 'VF', channels: '6', audioCodec: 'ac-3' }], audioTrack: 0 } as never;
    expect(e.audioTracks()[0]).toMatchObject({ lang: 'fr', channels: 6, selected: true, codec: 'ac-3' });
    const cues = [{ startTime: 5, endTime: 6, text: 'deux' }, { startTime: 1, endTime: 2, text: 'un' }];
    Object.defineProperty(v, 'textTracks', { value: [{ kind: 'subtitles', mode: 'showing', cues }] });
    e.hlsSubIndex = 0;
    expect(e.nativeCues().map((c) => c.text)).toEqual(['un', 'deux']);
    expect(v.textTracks[0]!.mode).toBe('hidden');
  });
});

describe('MpvEngine', () => {
  it('fin de lecture en erreur : évènement « error » ; vitesse envoyée à mpv', () => {
    const handlers: Record<string, (a: unknown) => void> = {};
    const ipc = { send: vi.fn(), on: (ev: string, fn: (a: unknown) => void) => { handlers[ev] = fn; } };
    const e = new MpvEngine(ipc, document.createElement('div'));
    const errors: Error[] = [];
    e.on('error', (err: Error) => errors.push(err));
    e.live = true;
    handlers['mpv-event-ended']!({ error: { message: 'fichier illisible' } });
    handlers['mpv-event-ended']!({ error: 'brut' });
    expect(errors.map((x) => x.message)).toEqual(['mpv:fichier illisible', 'mpv:brut']);
    e.setRate(1.25);
    expect(ipc.send).toHaveBeenLastCalledWith('mpv-set-prop', ['speed', 1.25]);
    expect(e.nativeCues()).toEqual([]);
  });
});

describe('NativeEngine', () => {
  it('ouverture, mode nuit, sous-titres et envois facultatifs au natif', async () => {
    const plugin = {
      addListener: vi.fn(async () => ({ remove: async () => undefined })),
      open: vi.fn(async () => undefined), update: vi.fn(async () => undefined), addSubtitles: vi.fn(async () => undefined),
      setNightMode: vi.fn(async () => undefined), whoResult: vi.fn(async () => undefined), setWho: vi.fn(async () => undefined),
      setKaraoke: vi.fn(async () => undefined), karaokeWordInfo: vi.fn(async () => undefined), setSubtitleDelay: vi.fn(async () => undefined),
    };
    const e = new NativeEngine(plugin as never, () => 0);
    await e.load({ url: 'https://x/v.mkv', startAt: 12, open: {} as never });
    expect(plugin.open).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://x/v.mkv', startPosition: 12 }));
    await expect(e.setNight(true)).resolves.toBe('on');
    expect(plugin.setNightMode).toHaveBeenCalledWith({ enabled: true });
    e.addSubtitles([]);
    e.addSubtitles([{ url: 'https://x/fr.srt', lang: 'fr', label: 'Français' }] as never);
    expect(plugin.addSubtitles).toHaveBeenCalledTimes(1);
    e.update({ title: 'T' });
    e.whoResult({ id: 1 });
    e.setWho(true);
    e.setKaraoke({ url: 'u' });
    e.karaokeWordInfo({ cue: 0 });
    e.setSubtitleDelay(12.4);
    expect(plugin.update).toHaveBeenCalledWith({ title: 'T' });
    expect(plugin.setWho).toHaveBeenCalledWith({ enabled: true });
    expect(plugin.setSubtitleDelay).toHaveBeenCalledWith({ ms: 12 });
    expect(plugin.setKaraoke).toHaveBeenCalled();
    expect(plugin.karaokeWordInfo).toHaveBeenCalled();
    expect(plugin.whoResult).toHaveBeenCalled();
    expect(e.nativeCues()).toEqual([]);
  });
});
