// Scène culte : recalage du moment de la réplique sur les sous-titres de la copie lue (logique pure).
import { describe, expect, it } from 'vitest';
import { REFINE_MAX_SHIFT, refinedAt, refinedWindow, sceneLaunchOf } from '../src/player/sceneRefine';

const src = (cues: Array<[number, string]>, offset = 0, rate = 1) => ({ cues: cues.map(([start, text]) => ({ start, end: start + 2, text })), offset, rate, lang: 'en' });
const scene = { lines: ['You talkin’ to me?', 'C’est à moi que tu parles ?'], at: 3000, before: 25, after: 35 };

describe('recalage d’une scène culte', () => {
  it('options de lancement : scène valide seulement', () => {
    expect(sceneLaunchOf({ scene })).toEqual(scene);
    expect(sceneLaunchOf({ scene: { ...scene, lines: ['', 3] } })).toBeNull();
    expect(sceneLaunchOf({ scene: { lines: ['a'], at: 'x' } })).toBeNull();
    expect(sceneLaunchOf({})).toBeNull();
    expect(sceneLaunchOf(null)).toBeNull();
  });

  it('la réplique la plus proche du moment estimé, dans la limite de dérive ; cadence et décalage de la piste appliqués', () => {
    expect(refinedAt([src([[100, 'You talkin’ to me?'], [2890, 'You talkin’ to me?']])], scene)).toBe(2890);
    expect(refinedAt([src([[1000, 'You talkin’ to me?']], 2, 1.04)], scene)).toBeNull(); // 1042 : trop loin
    expect(refinedAt([src([[2900, 'You talkin’ to me?']], 2, 1)], scene)).toBe(2902);
    expect(refinedAt([src([[3100, 'C’est à moi que tu parles ?']])], scene)).toBe(3100);
    expect(refinedAt([src([[3000 + REFINE_MAX_SHIFT + 5, 'You talkin’ to me?']])], scene)).toBeNull();
    expect(refinedAt([src([[2990, 'Something else entirely, really.']])], scene)).toBeNull();
  });

  it('fenêtre recalée seulement au-delà de 3 s d’écart', () => {
    expect(refinedWindow(scene, 2890)).toEqual({ start: 2865, stop: 2925, at: 2890 });
    expect(refinedWindow(scene, 3002)).toBeNull();
    expect(refinedWindow(scene, null)).toBeNull();
    expect(refinedWindow({ ...scene, at: 30 }, 10)).toEqual({ start: 0, stop: 45, at: 10 });
  });

  it('moment inconnu (introuvable en ligne) : la réplique la mieux notée dans tout le film, et la fenêtre suit toujours', () => {
    const blind = { ...scene, at: null };
    expect(sceneLaunchOf({ scene: blind })).toEqual(blind);
    expect(sceneLaunchOf({ scene: { ...blind, open: true } })).toEqual({ ...blind, open: true });
    expect(refinedAt([src([[100, 'You talking to me, man?'], [5400, 'You talkin’ to me?']])], blind)).toBe(5400);
    expect(refinedAt([src([[5400, 'Something else entirely, really.']])], blind)).toBeNull();
    expect(refinedWindow(blind, 5400)).toEqual({ start: 5375, stop: 5435, at: 5400 });
    expect(refinedWindow(blind, null)).toBeNull();
  });
});
