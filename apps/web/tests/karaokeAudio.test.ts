import { describe, expect, it } from 'vitest';
import { blockCachedRange, langKey, monoOf, resample } from '../src/karaoke/audio';

describe('son du karaoké', () => {
  it('rééchantillonne une sinusoïde de 48 kHz à 16 kHz sans la déformer', () => {
    const x = new Float32Array(48000);
    for (let i = 0; i < x.length; i++) x[i] = Math.sin((2 * Math.PI * 440 * i) / 48000);
    const y = resample(x, 48000);
    expect(y.length).toBe(16000);
    for (let j = 100; j < 15900; j += 777) expect(Math.abs(y[j]! - Math.sin((2 * Math.PI * 440 * j) / 16000))).toBeLessThan(0.02);
  });

  it('coupe ce qui dépasse 8 kHz (repliement)', () => {
    const x = new Float32Array(44100);
    for (let i = 0; i < x.length; i++) x[i] = Math.sin((2 * Math.PI * 12000 * i) / 44100);
    const y = resample(x, 44100);
    const rms = Math.sqrt(y.slice(200, -200).reduce((s, v) => s + v * v, 0) / (y.length - 400));
    expect(rms).toBeLessThan(0.05);
  });

  it('garde la voie centrale en 5.1 et moyenne la stéréo', () => {
    const fake = (ch: number) => ({ numberOfFrames: 2, numberOfChannels: ch, copyTo: (d: Float32Array, o: { planeIndex: number }) => d.set([o.planeIndex, o.planeIndex]) });
    expect(Array.from(monoOf(fake(6)))).toEqual([2, 2]);
    expect(Array.from(monoOf(fake(2)))).toEqual([0.5, 0.5]);
  });

  it('ramène les codes de langue à deux lettres', () => {
    expect(langKey('eng')).toBe('en');
    expect(langKey('fr-FR')).toBe('fr');
    expect(langKey(undefined)).toBe('');
  });

  it('ne relit pas deux fois le même bloc', async () => {
    const file = new Uint8Array(3000).map((_, i) => i % 251);
    let calls = 0;
    const range = blockCachedRange(async (a, b) => { calls++; return { data: file.slice(a, b + 1), total: file.length }; }, 1000, 4);
    const r1 = await range(10, 1500);
    const r2 = await range(900, 1999);
    expect(Array.from(r1.data.slice(0, 3))).toEqual([10, 11, 12]);
    expect(r1.data.length).toBe(1491);
    expect(r2.data[0]).toBe(900 % 251);
    expect(calls).toBe(2);
    expect((await range(2990, 4000)).data.length).toBe(10);
  });
});
