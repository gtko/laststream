interface FrameReply { id?: number; error?: string; data?: string; jpeg?: string; width?: number; height?: number }
export interface MpvFrame { width: number; height: number; rgba: Uint8ClampedArray<ArrayBuffer> }
interface MpvIpcEngine { ipc: { on(ev: string, fn: (a: unknown) => void): void; send(ev: string, a: unknown): void } }
interface FrameRequest { resolve(f: MpvFrame): void; reject(e: unknown): void; timer: ReturnType<typeof setTimeout> }
const pending = new WeakMap<object, { seq: number; requests: Map<number, FrameRequest> }>();

function bytesOf(b64: string): Uint8ClampedArray<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8ClampedArray(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function decodeFrame(a: FrameReply & { width: number; height: number }): Promise<MpvFrame> {
  if (a.data) return { width: a.width, height: a.height, rgba: bytesOf(a.data) };
  const bmp = await createImageBitmap(new Blob([bytesOf(a.jpeg ?? '')], { type: 'image/jpeg' }));
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  ctx.drawImage(bmp, 0, 0);
  if (bmp.close) bmp.close();
  return { width: c.width, height: c.height, rgba: ctx.getImageData(0, 0, c.width, c.height).data };
}

export function grabMpvFrame(engine: MpvIpcEngine, maxWidth = 1280, timeoutMs = 5000): Promise<MpvFrame> {
  let st = pending.get(engine);
  if (!st) {
    st = { seq: 0, requests: new Map() };
    pending.set(engine, st);
    const { requests } = st;
    engine.ipc.on('mpv-frame', (x) => {
      const a = x as FrameReply;
      const id = a?.id ?? -1;
      const r = requests.get(id);
      if (!r) return;
      requests.delete(id);
      clearTimeout(r.timer);
      if (a.error || !(a.data || a.jpeg) || !a.width || !a.height) r.reject(new Error('frame-unavailable'));
      else decodeFrame({ ...a, width: a.width, height: a.height }).then(r.resolve, r.reject);
    });
  }
  const id = ++st.seq;
  const { requests } = st;
  return new Promise<MpvFrame>((resolve, reject) => {
    const timer = setTimeout(() => { requests.delete(id); reject(new Error('frame-timeout')); }, timeoutMs);
    requests.set(id, { resolve, reject, timer });
    engine.ipc.send('mpv-frame', { id, maxWidth });
  });
}
