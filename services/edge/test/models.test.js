// Modèles chargés à la demande par l'app (LAST-1736) : relayés depuis la release GitHub du modèle, avec CORS.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import worker, { modelRequest } from '../src/index.js';

const get = async (path, github, init = {}, calls = []) => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, o) => { calls.push(String(url)); return github(String(url), o); };
  try {
    return await worker.fetch(new Request(`https://laststream.example${path}`, init), { APP_FILES: { get: async () => null }, CORE: { fetch: async () => new Response('core', { status: 404 }) } });
  } finally {
    globalThis.fetch = realFetch;
  }
};

describe('modèles', () => {
  it('noms stricts', () => {
    assert.deepEqual(modelRequest('/models/sensitive/tinyclip40-vision-int8.onnx.gz'), { key: 'sensitive/tinyclip40-vision-int8.onnx.gz', tag: 'models-sensitive-v1', type: 'application/gzip' });
    assert.equal(modelRequest('/models/sensitive/autre.onnx'), null);
    assert.equal(modelRequest('/models/sensitive/../x'), null);
    assert.equal(modelRequest('/models/'), null);
  });

  it('relaie la pièce jointe de la release, avec CORS et sans content-encoding', async () => {
    const calls = [];
    const r = await get('/models/sensitive/tinyclip40-vision-int8.onnx.gz', () => new Response('gz', { status: 200, headers: { 'content-length': '2' } }), {}, calls);
    assert.equal(r.status, 200);
    assert.deepEqual(calls, ['https://github.com/gtko/laststream/releases/download/models-sensitive-v1/tinyclip40-vision-int8.onnx.gz']);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    assert.equal(r.headers.get('content-type'), 'application/gzip');
    assert.equal(r.headers.get('content-encoding'), null);
    assert.equal(await r.text(), 'gz');
  });

  it('ne garde pas un 404 en cache (release publiée après coup)', async () => {
    const opts = [];
    await get('/models/sensitive/tinyclip40-vision-int8.onnx.gz', (_u, o) => { opts.push(o); return new Response('nf', { status: 404 }); });
    const cf = opts[0].cf;
    assert.equal(cf.cacheTtl, undefined);
    assert.deepEqual(cf.cacheTtlByStatus, { '200-299': 86400, '300-599': 0 });
  });

  it('pré-vol CORS, méthode refusée, fichier absent', async () => {
    const pre = await get('/models/sensitive/tinyclip40-vision-int8.onnx.gz', () => { throw new Error('pas d’appel'); }, { method: 'OPTIONS' });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), '*');
    const post = await get('/models/sensitive/tinyclip40-vision-int8.onnx.gz', () => { throw new Error('pas d’appel'); }, { method: 'POST' });
    assert.equal(post.status, 405);
    const missing = await get('/models/sensitive/tinyclip40-vision-int8.onnx.gz', () => new Response('no', { status: 404 }));
    assert.equal(missing.status, 404);
  });
});
