// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { getBufferLevel, hlsBuffer, mpvBufferProps, setBufferLevel } from '../src/player/bufferLevel';

const setMem = (v: number | undefined) => Object.defineProperty(navigator, 'deviceMemory', { value: v, configurable: true });

afterEach(() => { setMem(undefined); localStorage.clear(); delete document.documentElement.dataset.lite; });

describe('tampon par défaut selon l’appareil', () => {
  it('léger en mode économie, standard à 4 Go, large au-delà', () => {
    expect(getBufferLevel()).toBe('large');
    setMem(4);
    expect(getBufferLevel()).toBe('standard');
    document.documentElement.dataset.lite = '1';
    expect(getBufferLevel()).toBe('light');
  });
  it('le choix de la personne passe avant', () => {
    document.documentElement.dataset.lite = '1';
    setBufferLevel('max');
    expect(getBufferLevel()).toBe('max');
  });
  it('le niveau léger garde peu de vidéo en mémoire', () => {
    expect(hlsBuffer('light').maxBufferSize).toBeLessThan(hlsBuffer('standard').maxBufferSize);
    expect(mpvBufferProps('light')).toContainEqual(['demuxer-max-bytes', '64MiB']);
  });
});
