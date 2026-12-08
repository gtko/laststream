// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createKaraokeView } from '../src/karaoke/view';

describe('karaoké : boucle d’affichage', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('colore le mot en cours, marque les mots passés et pose la pastille', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const host = document.createElement('div');
    host.className = 'lp-subs';
    const line = document.createElement('span');
    line.textContent = 'un deux trois';
    host.append(line);
    document.body.append(host);
    const view = createKaraokeView({
      line: () => line,
      current: () => ({ index: 0, times: new Float32Array([0, 1, 1, 2, 2, 3]), colors: ['#f00', '', '#0f0'] }),
      time: () => 1.5,
      playing: () => false,
      style: () => 'pill',
    });
    view.wake();
    frames.shift()?.(0);
    const words = [...line.querySelectorAll<HTMLElement>('.kw')];
    expect(words.map((w) => w.className)).toEqual(['kw kw-past', 'kw kw-now', 'kw']);
    expect(words[0]?.dataset.kc).toBe('#f00');
    expect(words[2]?.style.getPropertyValue('--kc')).toBe('#0f0');
    expect(line.querySelector('.kw-pill')).not.toBeNull();
    expect(host.classList.contains('k-pill')).toBe(true);
    view.stop();
    host.remove();
  });
});
