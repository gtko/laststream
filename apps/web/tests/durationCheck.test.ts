// Fausse vidéo du débrideur (« Cette version n'est plus prête ») : repérée à sa durée, la lecture passe à une autre copie.
import { describe, expect, it, vi } from 'vitest';
import { DURATION_SETTLE_SEC, MIN_EPISODE_SEC, MIN_MOVIE_SEC, SCENE_SEARCH_STOP, durationTick, implausibleDuration } from '../src/player/durationCheck';
import type { DurationSession } from '../src/player/durationCheck';

describe('durée incohérente', () => {
  it('trop courte pour un film ou un épisode ; durée inconnue : pas de jugement', () => {
    expect(implausibleDuration({ duration: 12, type: 'movie' })).toBe(true);
    expect(implausibleDuration({ duration: MIN_MOVIE_SEC + 1, type: 'movie' })).toBe(false);
    expect(implausibleDuration({ duration: 600, type: 'tv' })).toBe(false);
    expect(implausibleDuration({ duration: MIN_EPISODE_SEC - 1, type: 'tv' })).toBe(true);
    expect(implausibleDuration({ duration: 0, type: 'movie' })).toBe(false);
    expect(implausibleDuration({ duration: Number.NaN, type: 'movie' })).toBe(false);
    expect(implausibleDuration({ duration: Number.POSITIVE_INFINITY, type: 'movie' })).toBe(false);
  });

  it('vidéo qui s’arrête avant la fin de la scène voulue', () => {
    expect(implausibleDuration({ duration: 3600, type: 'movie', needAt: 3900 })).toBe(true);
    expect(implausibleDuration({ duration: 3600, type: 'movie', needAt: 3603 })).toBe(false);
    expect(implausibleDuration({ duration: 7200, type: 'movie', needAt: null })).toBe(false);
  });

  it('lecteur : durée courte retenue après quelques secondes de lecture inchangée, une fois par lien ; hors ligne, en échec ou durée inconnue : rien', () => {
    const fail = vi.fn();
    const p: DurationSession = { mediaUrl: 'https://cdn.test/a', req: { type: 'movie' }, view: null };
    durationTick(p, { duration: 0, time: 0 }, fail, false);
    durationTick(p, { duration: 14, time: 0 }, fail, false);
    durationTick(p, { duration: 14, time: 2 }, fail, false);
    expect(fail).not.toHaveBeenCalled(); // pas encore assez de lecture pour conclure
    durationTick(p, { duration: 14, time: DURATION_SETTLE_SEC }, fail, false);
    expect(fail).toHaveBeenCalledWith('Durée de la vidéo incohérente : ce n’est pas le film');
    durationTick(p, { duration: 14, time: 9 }, fail, false); // même lien : une seule fois
    expect(fail).toHaveBeenCalledTimes(1);
    durationTick({ ...p, mediaUrl: 'b' }, { duration: 14, ended: true }, fail, true); // fichier hors ligne, film de la démo
    durationTick({ ...p, mediaUrl: 'c', failing: true }, { duration: 14, ended: true }, fail, false);
    // Recherche d'une scène dans la copie : l'arrêt provisoire ne compte pas ; une vraie fin de scène, si.
    durationTick({ ...p, mediaUrl: 'd', stopAt: SCENE_SEARCH_STOP }, { duration: 6000, ended: true }, fail, false);
    expect(fail).toHaveBeenCalledTimes(1);
    durationTick({ ...p, mediaUrl: 'e', stopAt: 6500 }, { duration: 6000, ended: true }, fail, false);
    expect(fail).toHaveBeenCalledTimes(2);
    durationTick({ mediaUrl: 'f', req: { type: 'tv' }, view: { local: true } as never }, { duration: 14, ended: true }, fail);
    expect(fail).toHaveBeenCalledTimes(2);
  });

  it('épisode de 20 min dont le moteur annonce d’abord une durée provisoire qui grandit : jamais rejeté', () => {
    const fail = vi.fn();
    const p: DurationSession = { mediaUrl: 'https://cdn.test/pblv-s03e245.mkv', req: { type: 'tv' }, view: null };
    // Reprise à 5 min : durée provisoire de 6 s, puis 12 s, 30 s… puis la vraie durée.
    const steps: Array<[number, number]> = [[6, 300], [12, 301], [30, 303], [60, 305], [1200, 306]];
    steps.forEach(([duration, time]) => durationTick(p, { duration, time }, fail, false));
    expect(fail).not.toHaveBeenCalled();
    expect(p.durationFor).toBe(p.mediaUrl);
    durationTick(p, { duration: 14, time: 400 }, fail, false); // lien déjà jugé bon
    expect(fail).not.toHaveBeenCalled();
  });

  it('fausse vidéo plus courte que l’observation : jugée dès sa fin', () => {
    const fail = vi.fn();
    const p: DurationSession = { mediaUrl: 'https://cdn.test/plus-prete.mp4', req: { type: 'tv' }, view: null };
    durationTick(p, { duration: 3, time: 0 }, fail, false);
    expect(fail).not.toHaveBeenCalled();
    durationTick(p, { duration: 3, time: 3, ended: true }, fail, false);
    expect(fail).toHaveBeenCalledTimes(1);
  });
});
