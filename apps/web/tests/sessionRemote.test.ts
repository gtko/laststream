/* Téléphone télécommande : état du lecteur envoyé au téléphone et commandes reçues. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const actions = { onAction: vi.fn(), seekTo: vi.fn() };
vi.mock('../src/player/sessionActions.js', () => actions);
vi.mock('../src/player/sessionTracks.js', () => ({
  allSubtitleTracks: () => [{ id: 3, label: 'Français', selected: true }, { id: 4, lang: 'en' }],
}));

const { S } = await import('../src/player/sessionState');
const { remoteControl, remoteSnapshot } = await import('../src/player/sessionRemote');
import type { PlayerSession } from '../src/player/sessionTypes';

function engine(st: Record<string, unknown> | null = { paused: false, time: 61.4, duration: 600, volume: 0.5, muted: false }) {
  return {
    state: () => st,
    audioTracks: () => [{ id: 1, title: 'VF', selected: true }, { id: 2 }],
    setMuted: vi.fn(),
    setVolume: vi.fn(),
  };
}

function session(eng = engine()): PlayerSession {
  return {
    req: { type: 'movie', id: '1', key: 'movie:1', name: 'Film' }, meta: { title: 'Film', poster: '', backdrop: '', logo: '', overview: '' },
    view: { index: 0 }, engine: eng, segments: [], addon: null, seasons: [], cur: {},
  } as unknown as PlayerSession;
}

beforeEach(() => { vi.clearAllMocks(); S.P = null; });

describe('télécommande : état envoyé au téléphone', () => {
  it('lecteur fermé : rien', () => {
    expect(remoteSnapshot()).toBeNull();
    expect(remoteControl({ a: 'toggle' })).toBe(false);
  });

  it('titre, position, volume et pistes', () => {
    S.P = session();
    expect(remoteSnapshot()).toMatchObject({
      title: 'Film', ready: true, paused: false, time: 61, dur: 600, vol: 0.5, muted: false, canSkip: false,
      audio: [{ id: '1', label: 'VF', on: true }, { id: '2', label: '?', on: false }],
      subs: [{ id: '3', label: 'Français', on: true }, { id: '4', label: 'en', on: false }],
    });
  });

  it('moteur pas encore prêt : état par défaut', () => {
    S.P = session(engine(null));
    expect(remoteSnapshot()).toMatchObject({ ready: false, paused: true, time: 0, dur: 0, vol: 1, muted: false });
  });
});

describe('télécommande : commandes', () => {
  it('lecture, pause, saut, position, volume, sourdine', () => {
    const eng = engine();
    S.P = session(eng);
    expect(remoteControl({ a: 'pause' })).toBe(true);
    expect(actions.onAction).toHaveBeenCalledWith('toggle-play');
    actions.onAction.mockClear();
    remoteControl({ a: 'play' }); // déjà en lecture : rien
    expect(actions.onAction).not.toHaveBeenCalled();
    remoteControl({ a: 'seek', by: -100 });
    expect(actions.seekTo).toHaveBeenLastCalledWith(0);
    remoteControl({ a: 'seek', by: 10 });
    expect(actions.seekTo).toHaveBeenLastCalledWith(71.4);
    remoteControl({ a: 'seekTo', t: 30 });
    expect(actions.seekTo).toHaveBeenLastCalledWith(30);
    remoteControl({ a: 'vol', v: 0.8 });
    expect(eng.setMuted).toHaveBeenCalledWith(false);
    expect(eng.setVolume).toHaveBeenCalled();
    remoteControl({ a: 'mute', on: true });
    expect(eng.setMuted).toHaveBeenLastCalledWith(true);
  });

  it('pistes, épisode suivant, saut de générique, arrêt ; commande inconnue refusée', () => {
    S.P = session();
    remoteControl({ a: 'audio', id: '2' });
    expect(actions.onAction).toHaveBeenCalledWith('audio', { id: '2' });
    remoteControl({ a: 'sub', id: '4' });
    expect(actions.onAction).toHaveBeenCalledWith('sub', { id: '4' });
    for (const a of ['toggle', 'next', 'skip', 'stop']) expect(remoteControl({ a })).toBe(true);
    expect(actions.onAction).toHaveBeenCalledWith('close');
    expect(remoteControl({ a: 'inconnue' })).toBe(false);
  });

  it('en pause : « play » relance la lecture', () => {
    S.P = session(engine({ paused: true, time: 5, duration: 10 }));
    remoteControl({ a: 'play' });
    expect(actions.onAction).toHaveBeenCalledWith('toggle-play');
  });
});
