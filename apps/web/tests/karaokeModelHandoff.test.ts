// Karaoké : le modèle est téléchargé par le fil de l'interface (seul à avoir le réseau) puis confié au travailleur.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const load = vi.fn();
vi.mock('../src/karaoke/model', async (orig) => ({ ...(await orig<object>()), loadModelFiles: (...a: unknown[]) => load(...a) }));
vi.mock('onnxruntime-web/wasm', () => ({
  env: { wasm: {} },
  InferenceSession: { create: vi.fn(async () => ({ inputNames: [], outputNames: [] })) },
  Tensor: class {},
}));

type Msg = { type: string; id?: number; model?: Uint8Array; tokens?: string; error?: string };
const workers: FakeWorker[] = [];
class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  sent: Array<{ msg: Msg; transfer?: Transferable[] }> = [];
  constructor() { workers.push(this); }
  postMessage(msg: Msg, transfer?: Transferable[]): void { this.sent.push({ msg, transfer }); }
}

beforeEach(() => { vi.resetModules(); workers.length = 0; load.mockReset(); vi.stubGlobal('Worker', FakeWorker); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('karaoké : modèle confié au travailleur', () => {
  it('fil de l’interface : télécharge puis transmet les octets sans copie', async () => {
    const model = new Uint8Array([1, 2, 3]);
    load.mockResolvedValue({ model, tokens: 'a 0' });
    const { speechInWorker } = await import('../src/karaoke/engine');
    void speechInWorker(new Float32Array(16), 16000);
    const w = workers[0]!;
    await vi.waitFor(() => expect(w.sent.some((s) => s.msg.type === 'prepare')).toBe(true));
    const prep = w.sent.find((s) => s.msg.type === 'prepare')!;
    expect(prep.msg).toMatchObject({ type: 'prepare', model, tokens: 'a 0' });
    expect(prep.transfer).toEqual([model.buffer]);
    expect(w.sent.find((s) => s.msg.type === 'speech')?.msg).not.toHaveProperty('source');
  });

  it('fil de l’interface : échec du téléchargement transmis, puis nouveau travailleur au prochain appel', async () => {
    load.mockRejectedValueOnce(new Error('model_http_404'));
    const { speechInWorker } = await import('../src/karaoke/engine');
    void speechInWorker(new Float32Array(16), 16000);
    await vi.waitFor(() => expect(workers[0]!.sent.find((s) => s.msg.type === 'prepare')?.msg).toEqual({ type: 'prepare', error: 'model_http_404' }));
    load.mockReturnValue(new Promise(() => undefined));
    void speechInWorker(new Float32Array(16), 16000);
    expect(workers.length).toBe(2);
  });

  it('travailleur : les demandes attendent le modèle, et une erreur de téléchargement les rejette', async () => {
    const replies: unknown[] = [];
    vi.stubGlobal('postMessage', (m: unknown) => { replies.push(m); });
    await import('../src/karaoke/worker');
    const send = (data: unknown) => (self as unknown as { onmessage(e: { data: unknown }): void }).onmessage({ data });
    send({ type: 'speech', id: 1, pcm: new Float32Array(16), rate: 16000 });
    await new Promise((r) => setTimeout(r, 0));
    expect(replies).toEqual([]);
    send({ type: 'prepare', error: 'model_http_404' });
    await vi.waitFor(() => expect(replies).toEqual([{ type: 'error', id: 1, error: 'model_http_404' }]));
  });

  it('travailleur : modèle reçu → prêt', async () => {
    const replies: unknown[] = [];
    vi.stubGlobal('postMessage', (m: unknown) => { replies.push(m); });
    await import('../src/karaoke/worker');
    (self as unknown as { onmessage(e: { data: unknown }): void }).onmessage({ data: { type: 'prepare', model: new Uint8Array(1), tokens: 'a 0' } });
    await vi.waitFor(() => expect(replies).toContainEqual({ type: 'ready' }));
  });
});
