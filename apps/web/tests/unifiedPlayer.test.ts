import { afterEach, describe, expect, it } from 'vitest';
import { chooseEngine, detectCaps, shouldRetryOnAv, type EngineInput } from '../src/player/engine';
import { createAndroidTransport, decodePayload } from '../src/player/androidMpv';
import { resetShell, shellHasFrames, shellHasLibvlc } from '../src/player/shell';
import { gestureKind, isVertical, levelAfter } from '../src/player/gestures';
import { extFromBytes } from '../src/player/avEngine';

afterEach(() => { resetShell(); });

const caps = detectCaps(() => '', { chromium: true, maxChannels: 2 });
const base: EngineInput = { shell: false, serverUp: false, probe: null, caps, notWebReady: false, name: 'film.mkv' };

describe('choix du moteur', () => {
  it('Android avec mpv : mpv, sous l’interface web', () => {
    const c = chooseEngine({ ...base, native: true, androidMpv: true });
    expect(c.engine).toBe('mpv');
    expect(c.backend).toBe('mpv');
    expect(c.host).toBe('android');
  });

  it('Android avec mpv : toujours mpv même si « libvlc » était réglé ; APK ancien sans mpv : ancien lecteur natif', () => {
    expect(chooseEngine({ ...base, native: true, androidMpv: true, desktopEngine: 'libvlc' }).engine).toBe('mpv');
    expect(chooseEngine({ ...base, native: true }).engine).toBe('native');
  });

  it('web sans serveur, format refusé par le navigateur : AVPlayer d’emblée ; avec serveur : transcodage', () => {
    expect(chooseEngine({ ...base, name: 'film.avi', av: true }).engine).toBe('av');
    expect(chooseEngine({ ...base, name: 'film.avi', av: false }).engine).toBe('direct');
    expect(chooseEngine({ ...base, name: 'film.avi', av: true, serverUp: true }).engine).toBe('hls');
  });

  it('web : fichier téléchargé dans un format refusé → AVPlayer s’il tourne ici, sinon message', () => {
    const local = { name: 'film.avi', container: 'avi' };
    expect(chooseEngine({ ...base, local, av: true }).engine).toBe('av');
    const no = chooseEngine({ ...base, local, av: false });
    expect(no.engine).toBe('direct');
    expect(no.unsupported).toBeTruthy();
  });

  it('web : relance demandée → AVPlayer ; jamais dans les apps', () => {
    expect(chooseEngine({ ...base, av: true, forceAv: true }).engine).toBe('av');
    expect(chooseEngine({ ...base, shell: true, av: false, forceAv: true }).engine).toBe('mpv');
  });

  it('relance AVPlayer : seulement après un refus de <video> en lecture directe, une fois', () => {
    expect(shouldRetryOnAv({ engine: 'direct', error: 'media-error:4', av: true, alreadyRetried: false })).toBe(true);
    expect(shouldRetryOnAv({ engine: 'direct', error: 'media-error:3', av: true, alreadyRetried: false })).toBe(true);
    expect(shouldRetryOnAv({ engine: 'direct', error: 'media-error:2', av: true, alreadyRetried: false })).toBe(false);
    expect(shouldRetryOnAv({ engine: 'hls', error: 'media-error:4', av: true, alreadyRetried: false })).toBe(false);
    expect(shouldRetryOnAv({ engine: 'direct', error: 'media-error:4', av: false, alreadyRetried: false })).toBe(false);
    expect(shouldRetryOnAv({ engine: 'direct', error: 'media-error:4', av: true, alreadyRetried: true })).toBe(false);
  });
});

describe('transport mpv Android', () => {
  function fakePlugin(extra: Record<string, string> = {}) {
    let listener: ((d: { event: string; payload: unknown }) => void) | null = null;
    const sent: string[] = [];
    return {
      sent,
      fire: (event: string, payload: unknown) => listener?.({ event, payload }),
      plugin: {
        isAvailable: async () => ({ available: true }),
        connect: async () => ({ info: { playerBackends: '["mpv"]', subtitleText: 'true', platform: 'android', ...extra } }),
        send: async ({ message }: { message: string }) => { sent.push(message); },
        getDevice: async () => ({ volume: 0.5, brightness: -1, fullscreen: false }),
        setDevice: async () => ({}),
        addListener: async (_e: 'signal', fn: (d: { event: string; payload: unknown }) => void) => { listener = fn; return { remove: async () => undefined }; },
      },
    };
  }

  it('envoie [méthode, paramètre] comme la coque Windows et relaie les signaux', async () => {
    const f = fakePlugin();
    const t = await createAndroidTransport(f.plugin);
    expect(t?.kind).toBe('android');
    expect(t?.info.subtitleText).toBe('true');
    t?.send('mpv-command', ['stop']);
    t?.send('app-ready');
    expect(f.sent).toEqual(['["mpv-command",["stop"]]', '["app-ready"]']);
    const got: unknown[] = [];
    t?.on('mpv-prop-change', (a) => got.push(a));
    f.fire('mpv-prop-change', { name: 'pause', data: true });
    f.fire('mpv-prop-change', '{"name":"time-pos","data":12.5}');
    expect(got).toEqual([{ name: 'pause', data: true }, { name: 'time-pos', data: 12.5 }]);
  });

  it('vidéo envoyée directement à l’écran : demandée seulement si la coque sait le faire', async () => {
    const f = fakePlugin({ directVideo: 'true' });
    await createAndroidTransport(f.plugin);
    expect(f.sent).toEqual(['["mpv-set-direct",true]']);
  });

  it('capacités : images de mpv, jamais libVLC', async () => {
    const f = fakePlugin();
    await createAndroidTransport(f.plugin);
    f.fire('player-capabilities', { backends: ['mpv'], frame: true });
    expect(shellHasFrames()).toBe(true);
    expect(shellHasLibvlc()).toBe(false);
  });

  it('charge texte ordinaire laissée telle quelle', () => {
    expect(decodePayload('Bonjour')).toBe('Bonjour');
    expect(decodePayload('{oops')).toBe('{oops');
    expect(decodePayload([1])).toEqual([1]);
  });
});

describe('gestes tactiles', () => {
  it('moitié gauche : luminosité (si réglable), droite : volume', () => {
    expect(gestureKind(0.2, true)).toBe('brightness');
    expect(gestureKind(0.2, false)).toBe('volume');
    expect(gestureKind(0.8, true)).toBe('volume');
  });

  it('glisser vers le haut monte le niveau, borné à 0..1', () => {
    expect(levelAfter(0.5, -150, 400)).toBeCloseTo(1);
    expect(levelAfter(0.5, 75, 400)).toBeCloseTo(0.25);
    expect(levelAfter(0.1, 1000, 400)).toBe(0);
  });

  it('un geste est vertical et franc ; un tapotement ou un glissement de côté n’en est pas un', () => {
    expect(isVertical(2, 30)).toBe(true);
    expect(isVertical(3, 8)).toBe(false);
    expect(isVertical(40, 30)).toBe(false);
  });
});

describe('AVPlayer : conteneur reconnu aux premiers octets', () => {
  const bytes = (...parts: (number[] | string)[]) => new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));
  it('MKV, MP4, FLV, Ogg, AVI', () => {
    expect(extFromBytes(bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f]))).toBe('mkv');
    expect(extFromBytes(bytes([0, 0, 0, 0x20], 'ftypisom'))).toBe('mp4');
    expect(extFromBytes(bytes('FLV', [1, 5]))).toBe('flv');
    expect(extFromBytes(bytes('OggS', [0]))).toBe('ogg');
    expect(extFromBytes(bytes('RIFF', [0, 0, 0, 0], 'AVI '))).toBe('avi');
  });
  it('inconnu ou trop court : rien (AVPlayer garde l’extension de l’URL)', () => {
    expect(extFromBytes(bytes('<html>'))).toBeUndefined();
    expect(extFromBytes(bytes([0x1a]))).toBeUndefined();
    expect(extFromBytes(undefined)).toBeUndefined();
  });
});
