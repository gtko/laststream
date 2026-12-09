// Le travailleur du floutage a leur propre portée globale : le réseau branché au démarrage de l'app n'y existe
// pas. Il doit le brancher lui-même, sinon le téléchargement du modèle échoue en « network_not_provided ».
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('onnxruntime-web/wasm', () => ({ env: { wasm: {} }, InferenceSession: { create: vi.fn() }, Tensor: class {} }));

// Modules neufs : le réseau branché par la configuration des tests ne doit pas masquer un oubli.
beforeEach(() => { vi.resetModules(); });
afterEach(() => { vi.unstubAllGlobals(); });

async function netAfterImport(worker: string): Promise<Response> {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('ok')));
  await import(worker);
  const { netFetch } = await import('../src/ml/net');
  return netFetch('https://example.test/model.onnx');
}

describe('réseau dans les travailleurs de modèles', () => {
  it('floutage des scènes sensibles', async () => {
    expect(await (await netAfterImport('../src/sensitive/worker')).text()).toBe('ok');
  });
});
