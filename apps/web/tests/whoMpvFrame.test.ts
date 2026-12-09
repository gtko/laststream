// « Qui est à l'écran ? » avec mpv (LAST-1692) : la coque annonce `frame`, la page demande l'image affichée par `mpv-frame`.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MpvEngine } from '../src/player/engines.js';
import { grabMpvFrame } from '../src/player/mpvFrame';
import { recordPlayerCapabilities, resetShell, shellHasFrames } from '../src/player/shell';

afterEach(() => { resetShell(); vi.useRealTimers(); });

function fakeShell() {
  const sent: Array<[string, unknown]> = [];
  const handlers = new Map<string, Array<(a: unknown) => void>>();
  const ipc = {
    send: (e: string, a?: unknown) => sent.push([e, a]),
    on: (e: string, fn: (a: unknown) => void) => { handlers.set(e, [...(handlers.get(e) || []), fn]); },
  };
  const signal = (e: string, a: unknown) => (handlers.get(e) || []).forEach((fn) => fn(a));
  return { ipc, sent, signal };
}

describe('capacité « frame » de la coque', () => {
  it('annoncée par la nouvelle coque, absente de l’ancienne', () => {
    expect(shellHasFrames()).toBe(false);
    recordPlayerCapabilities({ backends: ['mpv'], frame: true });
    expect(shellHasFrames()).toBe(true);
    recordPlayerCapabilities({ backends: ['mpv'] });
    expect(shellHasFrames()).toBe(false);
  });
});

describe('grabMpvFrame', () => {
  it('demande l’image et reçoit la bonne réponse, même si une autre arrive avant', async () => {
    const { ipc, sent, signal } = fakeShell();
    const engine = new MpvEngine(ipc, document.createElement('div'));
    const first = grabMpvFrame(engine, 640);
    const second = grabMpvFrame(engine, );
    const asks = sent.filter(([e]) => e === 'mpv-frame').map(([, a]) => a);
    expect(asks).toEqual([{ id: 1, maxWidth: 640 }, { id: 2, maxWidth: 1280 }]);
    signal('mpv-frame', { id: 2, width: 1, height: 1, data: 'AQID/w==' });
    signal('mpv-frame', { id: 1, error: 'unavailable' });
    // Pixels RGBA décodés du base64 (la coque Windows) ; l'app Android envoie un JPEG (`jpeg`), décodé de la même façon.
    await Promise.all([
      expect(second).resolves.toEqual({ width: 1, height: 1, rgba: new Uint8ClampedArray([1, 2, 3, 255]) }),
      expect(first).rejects.toThrow('frame-unavailable'),
    ]);
  });

  it('décode l’image JPEG de l’application Android dans un canevas', async () => {
    const close = vi.fn();
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 2, height: 1, close })));
    const pixels = new Uint8ClampedArray(8).fill(7);
    const ctx = { drawImage: vi.fn(), getImageData: vi.fn(() => ({ data: pixels })) };
    const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as GPUCanvasContext);
    const { ipc, signal } = fakeShell();
    const engine = new MpvEngine(ipc, document.createElement('div'));
    const p = grabMpvFrame(engine, 320);
    signal('mpv-frame', { id: 1, width: 2, height: 1, jpeg: '/9j/' });
    await expect(p).resolves.toEqual({ width: 2, height: 1, rgba: pixels });
    expect(ctx.drawImage).toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
    spy.mockRestore();
    vi.unstubAllGlobals();
  });

  it('ignore une réponse sans demande', () => {
    const { ipc, signal } = fakeShell();
    const engine = new MpvEngine(ipc, document.createElement('div'));
    void grabMpvFrame(engine).catch(() => undefined);
    expect(() => signal('mpv-frame', { id: 99, width: 1, height: 1, data: 'AQID/w==' })).not.toThrow();
    expect(() => signal('mpv-frame', null)).not.toThrow();
  });

  it('abandonne si la coque ne répond pas', async () => {
    vi.useFakeTimers();
    const { ipc } = fakeShell();
    const engine = new MpvEngine(ipc, document.createElement('div'));
    const p = grabMpvFrame(engine, 1280, 1000);
    vi.advanceTimersByTime(1001);
    await expect(p).rejects.toThrow('frame-timeout');
  });
});
