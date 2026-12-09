import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AudioReader } from '../src/karaoke/audio';
import { createKaraoke } from '../src/karaoke/engine';

// Pas de téléchargement du modèle dans ces tests : le travailleur est factice.
vi.mock('../src/karaoke/model', async (orig) => ({ ...(await orig<object>()), loadModelFiles: () => new Promise(() => undefined) }));

const cue = (start: number, end: number, text: string) => ({ start, end, text });

/** Travailleur factice : chaque mot dure 0,5 s depuis le début de l'extrait. */
class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  postMessage(msg: { type: string; id: number; words?: string[] }): void {
    const n = msg.words?.length ?? 0;
    const times = Float32Array.from({ length: n * 2 }, (_, k) => (k >> 1) * 0.5 + (k % 2) * 0.5);
    setTimeout(() => this.onmessage?.({ data: { type: 'done', id: msg.id, times, ms: 7 } }), 0);
  }
}

const reader = (): AudioReader => ({
  size: 1234,
  duration: 60,
  startTime: 0,
  read: async (start, end) => ({ data: new Float32Array(Math.round((end - start) * 16000)), rate: 16000 }),
  close: () => undefined,
});

describe('karaoké : moteur', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('cale les mots du passage lu sur la voix', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const onChange = vi.fn();
    const k = createKaraoke({ cues: [cue(1, 3, 'bonjour tout le monde'), cue(3.5, 5, 'ça va')], openAudio: async () => reader(), toVideo: (t) => t, onChange });
    expect(k.times(0)).toBeNull();
    k.update(1);
    await vi.waitFor(() => expect(k.precise(1)).toBe(true));
    const t = k.times(0);
    expect(t?.length).toBe(8);
    expect(t?.[0]).toBeCloseTo(0.6); // début de l'extrait : 1 s moins la marge de 0,4 s
    expect(k.times(1)?.[2]).toBeCloseTo(0.6 + 2.5);
    expect(k.state()).toBe('ready');
    expect(k.stats().chunks).toBe(1);
    expect(k.times(9)).toBeNull();
    expect(onChange).toHaveBeenCalled();
    k.dispose();
  });

  it('sans son : mots répartis selon les syllabes', async () => {
    const k = createKaraoke({ cues: [cue(0, 2, 'un deux')], openAudio: () => Promise.reject(new Error('codec')), toVideo: (t) => t + 1 });
    k.update(0);
    await vi.waitFor(() => expect(k.state()).toBe('approx'));
    const t = k.times(0);
    expect(t?.length).toBe(4);
    expect(t?.[0]).toBeGreaterThan(1);
    expect(t?.[3]).toBeLessThan(3);
    expect(k.precise(0)).toBe(false);
    k.dispose();
  });
});
