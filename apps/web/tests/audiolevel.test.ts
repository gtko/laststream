/* Niveau sonore dans la bande de la voix (synchro auto des sous-titres) : graphe WebAudio branché à la demande. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLevelProbe, levelProbeSupported } from '../src/player/audiolevel';

class FakeCtx {
  state = 'running';
  destination = {};
  resume = vi.fn(() => Promise.resolve());
  createMediaElementSource() { return { connect: vi.fn() }; }
  createBiquadFilter() { return { type: '', frequency: { value: 0 }, Q: { value: 0 }, connect: vi.fn() }; }
  createAnalyser() {
    return { fftSize: 0, getFloatTimeDomainData: (buf: Float32Array) => buf.fill(0.5) };
  }
}

function video(src: string, extra: Partial<Record<'paused' | 'seeking' | 'readyState' | 'currentTime', unknown>> = {}): HTMLVideoElement {
  const v = document.createElement('video');
  Object.defineProperty(v, 'currentSrc', { value: src });
  for (const [k, val] of Object.entries({ paused: false, seeking: false, readyState: 4, currentTime: 12.3, ...extra })) Object.defineProperty(v, k, { value: val, writable: true });
  return v;
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('analyse du niveau sonore', () => {
  it('refusée sans WebAudio ou sur un flux d’une autre origine', () => {
    vi.stubGlobal('AudioContext', undefined);
    expect(levelProbeSupported(video('blob:x')).ok).toBe(false);
    expect(createLevelProbe(video('blob:x')).ok).toBe(false);
    vi.stubGlobal('AudioContext', FakeCtx);
    expect(levelProbeSupported(video('https://ailleurs.example/v.mp4')).ok).toBe(false);
    expect(createLevelProbe(video('https://ailleurs.example/v.mp4')).ok).toBe(false);
    expect(levelProbeSupported(video('')).ok).toBe(false);
    expect(levelProbeSupported(video('blob:x'))).toEqual({ ok: true, reason: '' });
    expect(levelProbeSupported(video(location.origin + '/v.m3u8')).ok).toBe(true);
  });

  it('mesure le niveau pendant la lecture et compte les secondes couvertes', () => {
    vi.useFakeTimers();
    vi.stubGlobal('AudioContext', FakeCtx);
    const v = video('blob:x');
    const probe = createLevelProbe(v);
    if (!probe.ok) throw new Error('analyse refusée');
    probe.start();
    vi.advanceTimersByTime(250);
    expect(probe.samples).toHaveLength(2);
    expect(probe.samples[0]).toEqual({ t: 12.3, v: 0.5 });
    expect(probe.seconds()).toBe(1);
    Object.defineProperty(v, 'paused', { value: true });
    vi.advanceTimersByTime(300);
    expect(probe.samples).toHaveLength(2);
    probe.stop();
    // Un second relevé réutilise le graphe déjà branché sur la vidéo.
    const again = createLevelProbe(v);
    expect(again.ok).toBe(true);
  });

  it('un graphe impossible à brancher donne un refus lisible', () => {
    class Broken extends FakeCtx { override createBiquadFilter(): never { throw new Error('non'); } }
    vi.stubGlobal('AudioContext', Broken);
    const r = createLevelProbe(video('blob:y'));
    expect(r.ok).toBe(false);
  });
});
