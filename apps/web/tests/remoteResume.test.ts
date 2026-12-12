// Reprise synchronisée côté lecteur : envoi de la position en pause et proposition de rejoindre la position d'un autre appareil.
import { afterEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ save: vi.fn(), seek: vi.fn() }));
vi.mock('../src/player/sessionTick', () => ({ saveProgress: calls.save }));
vi.mock('../src/player/sessionActions', () => ({ seekTo: calls.seek }));

import type { OwnProgress } from '../src/data/ownSync';
import { REMOTE_PROGRESS_EVENT } from '../src/data/progressSync';
import { movedSinceSave, onRemoteProgress, PAUSED_SAVE_DELAY_MS, remoteJumpTarget, savePausedPosition, schedulePausedSave, watchRemoteResume } from '../src/player/remoteResume';
import { S } from '../src/player/sessionState';

const item = (over: Partial<OwnProgress> = {}): OwnProgress => ({
  type: 'series', tmdbId: 46296, season: 2, episode: 7, positionSec: 1810, durationSec: 3400, updatedAt: '2026-12-12T20:00:00Z', finished: false, ...over,
});
const here = { key: 'tv:46296', season: 2, episode: 7, paused: true, time: 52 };

/** Lecteur ouvert simulé : moteur (position, pause) et interface (toast). */
function fakePlayer(st: { paused: boolean; time: number }, extra: Record<string, unknown> = {}) {
  const toast = vi.fn();
  S.ui = { toast } as never;
  S.P = { engine: { state: () => st }, view: {}, req: { key: 'tv:46296' }, cur: { season: 2, episode: 7 }, ...extra } as never;
  return { toast };
}

afterEach(() => {
  S.P = null;
  calls.save.mockClear();
  calls.seek.mockClear();
  vi.useRealTimers();
});

describe('remoteJumpTarget', () => {
  it('même épisode, ce lecteur en pause, position éloignée : proposée', () => {
    expect(remoteJumpTarget(here, item())).toBe(1810);
    expect(remoteJumpTarget({ key: 'movie:603', paused: true, time: 0 }, item({ type: 'movie', tmdbId: 603, season: null, episode: null, positionSec: 600 }))).toBe(600);
  });

  it('rien en lecture, autre titre, autre épisode, fin, début ou position voisine', () => {
    expect(remoteJumpTarget({ ...here, paused: false }, item())).toBeNull();
    expect(remoteJumpTarget({ ...here, key: 'tv:1' }, item())).toBeNull();
    expect(remoteJumpTarget(here, item({ episode: 8 }))).toBeNull();
    expect(remoteJumpTarget(here, item({ finished: true }))).toBeNull();
    expect(remoteJumpTarget(here, item({ positionSec: 3 }))).toBeNull();
    expect(remoteJumpTarget({ ...here, time: 1800 }, item())).toBeNull();
  });
});

describe('position envoyée en pause', () => {
  it('movedSinceSave : rien envoyé encore, ou au moins une seconde d’écart', () => {
    expect(movedSinceSave(undefined, 10)).toBe(true);
    expect(movedSinceSave(10, 10.5)).toBe(false);
    expect(movedSinceSave(10, 11)).toBe(true);
  });

  it('pause à une nouvelle position : envoi ; même position, lecture en cours ou sans lecteur : rien', () => {
    savePausedPosition();
    fakePlayer({ paused: true, time: 300 }, { lastSavePos: 120 });
    savePausedPosition();
    fakePlayer({ paused: true, time: 300 }, { lastSavePos: 300 });
    savePausedPosition();
    fakePlayer({ paused: false, time: 300 });
    savePausedPosition();
    expect(calls.save).toHaveBeenCalledTimes(1);
    expect(calls.save).toHaveBeenCalledWith(true);
  });

  it('saut en pause : un seul envoi, 1,2 s après le dernier mouvement', () => {
    vi.useFakeTimers();
    fakePlayer({ paused: true, time: 900 });
    schedulePausedSave();
    vi.advanceTimersByTime(PAUSED_SAVE_DELAY_MS - 100);
    schedulePausedSave();
    vi.advanceTimersByTime(PAUSED_SAVE_DELAY_MS - 100);
    expect(calls.save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(calls.save).toHaveBeenCalledTimes(1);
  });
});

describe('reprise d’un autre appareil pendant la pause', () => {
  it('toast « Mis en pause à … sur un autre appareil » ; son bouton place la lecture', () => {
    const { toast } = fakePlayer({ paused: true, time: 52 });
    watchRemoteResume();
    window.dispatchEvent(new CustomEvent(REMOTE_PROGRESS_EVENT, { detail: item() }));
    expect(toast).toHaveBeenCalledTimes(1);
    expect(String(toast.mock.calls[0]?.[0])).toContain('30:10');
    (toast.mock.calls[0]![2] as { run: () => void }).run();
    expect(calls.seek).toHaveBeenCalledWith(1810);
  });

  it('lecture en cours ici, titre d’addon ou lecteur fermé : rien', () => {
    const { toast } = fakePlayer({ paused: false, time: 52 });
    onRemoteProgress(item());
    fakePlayer({ paused: true, time: 52 }, { addon: { base: 'x' }, cur: {} });
    onRemoteProgress(item());
    S.P = null;
    onRemoteProgress(item());
    expect(toast).not.toHaveBeenCalled();
  });
});
