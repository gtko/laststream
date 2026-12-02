// Tests du Worker (src/worker.js) : redirection www vers la racine, relais /api/* vers l'app, assets pour le reste.
// Lancer avec `npm test` (node:test, aucune dépendance).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { paymentRedirect, pricesVisible, resetFlagsCache, showPricesIn } from '../src/worker.js';

const LATEST = {
  versionName: '1.0.24',
  size: 1234,
  sha256: 'abc123',
  notes: 'Notes de version',
  extra: 'champ non relayé',
};

// Faux environnement : ASSETS et APP enregistrent leurs appels et répondent sans réseau.
// APP renvoie un latest.json dont l'url pointe sur la plateforme demandée (android ou tauri/<plateforme>).
function fakeEnv() {
  const seen = { assets: [], app: [] };
  return {
    seen,
    ASSETS: {
      fetch: async (request) => {
        seen.assets.push(request.url);
        return new Response('asset', { status: 200 });
      },
    },
    APP: {
      fetch: async (input) => {
        const url = String(input);
        seen.app.push(url);
        const platform = url.slice('https://app.laststream.app/app/'.length, -'/latest.json'.length);
        return Response.json({ ...LATEST, url: `https://app.laststream.app/app/${platform}/laststream.apk` });
      },
    },
  };
}

const get = (url, env) => worker.fetch(new Request(url), env);

test('www.laststream.app/guides/x?y=1 : 301 vers la racine, chemin et requête conservés', async () => {
  const env = fakeEnv();
  const res = await get('https://www.laststream.app/guides/x?y=1', env);
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('location'), 'https://laststream.app/guides/x?y=1');
  assert.deepEqual(env.seen.assets, []);
  assert.deepEqual(env.seen.app, []);
});

test('www.laststream.app/ : 301 vers https://laststream.app/', async () => {
  const env = fakeEnv();
  const res = await get('https://www.laststream.app/', env);
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('location'), 'https://laststream.app/');
  assert.deepEqual(env.seen.assets, []);
});

test('www.laststream.app/api/* : la redirection passe avant le relais /api (x et android)', async () => {
  for (const path of ['/api/x', '/api/android']) {
    const env = fakeEnv();
    const res = await get('https://www.laststream.app' + path, env);
    assert.equal(res.status, 301, path);
    assert.equal(res.headers.get('location'), 'https://laststream.app' + path, path);
    assert.deepEqual(env.seen.app, [], path);
    assert.deepEqual(env.seen.assets, [], path);
  }
});

test('laststream.app/ : servi par ASSETS', async () => {
  const env = fakeEnv();
  const res = await get('https://laststream.app/', env);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'asset');
  assert.deepEqual(env.seen.assets, ['https://laststream.app/']);
  assert.deepEqual(env.seen.app, []);
});

// Android : flux de l'APK ; Windows, Mac (Apple Silicon, Intel), Linux : flux de l'app Tauri.
const ROUTES = {
  android: 'android',
  windows: 'tauri/windows-x86_64',
  'macos-aarch64': 'tauri/macos-aarch64',
  'macos-x86_64': 'tauri/macos-x86_64',
  linux: 'tauri/linux-x86_64',
};
for (const [route, platform] of Object.entries(ROUTES)) {
  test(`laststream.app/api/${route} : relais de ${platform}/latest.json depuis app.laststream.app`, async () => {
    const env = fakeEnv();
    const res = await get(`https://laststream.app/api/${route}`, env);
    assert.equal(res.status, 200);
    assert.deepEqual(env.seen.app, [`https://app.laststream.app/app/${platform}/latest.json`]);
    assert.deepEqual(env.seen.assets, []);
    assert.deepEqual(await res.json(), {
      versionName: LATEST.versionName,
      size: LATEST.size,
      url: `https://app.laststream.app/app/${platform}/laststream.apk`,
      sha256: LATEST.sha256,
      notes: LATEST.notes,
    });
  });
}

test('laststream.app/api/windows : fichier hors de app/tauri/windows-x86_64/ refusé (ancienne app comprise)', async () => {
  const envWith = (url) => ({ ASSETS: { fetch: async () => new Response('asset') }, APP: { fetch: async () => Response.json({ ...LATEST, url }) } });
  for (const bad of [
    'https://app.laststream.app/app/windows/Laststream-Setup-1.0.24.exe',
    'https://app.laststream.app/app/tauri/linux-x86_64/Laststream-1.0.60-linux-x86_64.AppImage',
    'https://app.laststream.app/app/tauri/windows-x86_64/../x.exe',
  ]) {
    assert.equal((await get('https://laststream.app/api/windows', envWith(bad))).status, 502, bad);
  }
});

test('laststream.app/api/autre : non relayé, servi par ASSETS', async () => {
  const env = fakeEnv();
  const res = await get('https://laststream.app/api/autre', env);
  assert.equal(res.status, 200);
  assert.deepEqual(env.seen.assets, ['https://laststream.app/api/autre']);
  assert.deepEqual(env.seen.app, []);
});

test('laststream.app/api/android : APK d\'une release GitHub du dépôt accepté, autre hôte refusé', async () => {
  const gh = 'https://github.com/gtko/laststream/releases/download/v1.0.45/Laststream-1.0.45.apk';
  const envWith = (url) => ({ ASSETS: { fetch: async () => new Response('asset') }, APP: { fetch: async () => Response.json({ ...LATEST, url }) } });
  const ok = await get('https://laststream.app/api/android', envWith(gh));
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).url, gh);
  for (const bad of ['https://evil.example/x.apk', 'https://github.com/autre/depot/releases/download/v1/x.apk']) {
    assert.equal((await get('https://laststream.app/api/android', envWith(bad))).status, 502, bad);
  }
  // Windows : seulement app.laststream.app.
  const win = await get('https://laststream.app/api/windows', envWith(gh.replace('.apk', '.exe')));
  assert.equal(win.status, 502);
});

test('polices : en-tête CORS pour le formulaire de paiement Stripe ; autres assets sans', async () => {
  const env = fakeEnv();
  const font = await get('https://laststream.app/assets/fonts/jakarta-latin-400.woff2', env);
  assert.equal(font.headers.get('access-control-allow-origin'), '*');
  const page = await get('https://laststream.app/paiement/', env);
  assert.equal(page.headers.get('access-control-allow-origin'), null);
});

test('tarifs « Bientôt » : la page de paiement renvoie vers la section tarif de la bonne langue', async () => {
  assert.equal(paymentRedirect('/paiement/'), '/#tarif');
  assert.equal(paymentRedirect('/paiement'), '/#tarif');
  assert.equal(paymentRedirect('/en/payment/'), '/en/#tarif');
  assert.equal(paymentRedirect('/pt-BR/payment/'), '/pt-BR/#tarif');
  assert.equal(paymentRedirect('/zh-TW/payment/index.html'), '/zh-TW/#tarif');
  for (const other of ['/', '/en/', '/paiement.js', '/paiement.css', '/guides/', '/en/payment/x']) assert.equal(paymentRedirect(other), null, other);
  resetFlagsCache();
  const env = fakeEnv();
  const r = await get('https://laststream.app/paiement/?euros=36', env);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/#tarif');
  assert.deepEqual(env.seen.assets, []);
});

// Flags du serveur (GET /flags via APP) : `flags` = réponse servie, ou une erreur.
function flagsEnv(flags, html = '<!doctype html><html><body class="home" data-tarifs="bientot"><p>24 €</p></body></html>') {
  const seen = { assets: [], app: [] };
  return {
    seen,
    ASSETS: {
      fetch: async (request) => {
        seen.assets.push(request.url);
        return new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
      },
    },
    APP: {
      fetch: async (input) => {
        seen.app.push(String(input));
        if (flags instanceof Error) throw flags;
        return Response.json(flags);
      },
    },
  };
}

test('flags : prix visibles seulement avec « tarifs » actif et « beta » coupé ; serveur injoignable = masqués', async () => {
  const cases = [
    [{ beta: false, tarifs: true }, true],
    [{ beta: true, tarifs: true }, false],
    [{ beta: false, tarifs: false }, false],
    [new Error('réseau'), false],
  ];
  for (const [flags, visible] of cases) {
    resetFlagsCache();
    const env = flagsEnv(flags);
    assert.equal(await pricesVisible(env), visible, JSON.stringify(flags));
    assert.deepEqual(env.seen.app, ['https://app.laststream.app/flags']);
  }
  // Cache d'une minute : pas de nouvel appel.
  resetFlagsCache();
  await pricesVisible(flagsEnv({ beta: false, tarifs: true }));
  const env = flagsEnv({ beta: true, tarifs: false });
  assert.equal(await pricesVisible(env), true);
  assert.deepEqual(env.seen.app, []);
  resetFlagsCache();
});

test('flags : prix visibles -> attribut data-tarifs retiré et page de paiement servie ; sinon page intacte', async () => {
  resetFlagsCache();
  let env = flagsEnv({ beta: false, tarifs: true });
  let res = await get('https://laststream.app/', env);
  const html = await res.text();
  assert.match(html, /<body class="home"><p>/);
  assert.doesNotMatch(html, /data-tarifs/);
  res = await get('https://laststream.app/paiement/', env);
  assert.equal(res.status, 200);

  resetFlagsCache();
  env = flagsEnv({ beta: true, tarifs: true });
  res = await get('https://laststream.app/', env);
  assert.match(await res.text(), /data-tarifs="bientot"/);
  res = await get('https://laststream.app/en/payment/', env);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/en/#tarif');
  resetFlagsCache();
});

test('showPricesIn : ne touche que <body>', () => {
  assert.equal(showPricesIn('<div data-tarifs="bientot"></div><body id="x" data-tarifs="bientot" lang="fr">'), '<div data-tarifs="bientot"></div><body id="x" lang="fr">');
});
