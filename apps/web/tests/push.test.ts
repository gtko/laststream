import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Notifications push (LAST-1701) : abonnement de l'appareil pour un profil, côté navigateur (Web Push). */

const calls: Array<{ path: string; method: string; body?: unknown }> = [];
let server: { web: { publicKey: string } | null; fcm: { projectId: string; appId: string; apiKey: string; senderId: string } | null } = { web: { publicKey: 'BAAA' }, fcm: null };
/** Réponses du serveur à varier par test : chemin (fin) en échec, résultat de l'essai, sujets retrouvés. */
const reply = { failing: null as string | null, test: 'ok' as string, topics: ['recap'] as string[] | null };

vi.mock('../src/data/userApi', () => ({
  call: vi.fn(async (path: string, o: { method?: string; body?: unknown } = {}) => {
    calls.push({ path, method: o.method ?? 'GET', body: o.body });
    if (reply.failing !== null && path.endsWith(reply.failing)) throw new Error('hors ligne');
    if (path.endsWith('/push') && (o.method ?? 'GET') === 'GET') return server;
    if (path.endsWith('/lookup')) return { topics: reply.topics };
    if (path.endsWith('/test')) return { result: reply.test };
    return { topics: ['recap'] };
  }),
}));

const sub = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
  options: { applicationServerKey: null as ArrayBuffer | null },
  toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) } }),
  unsubscribe: vi.fn(async () => true),
};
let current: typeof sub | null = null;
const pushManager = {
  getSubscription: vi.fn(async () => current),
  subscribe: vi.fn(async () => {
    current = sub;
    return sub;
  }),
};
const registration = { pushManager };

beforeEach(() => {
  vi.resetModules();
  calls.length = 0;
  current = null;
  Object.assign(reply, { failing: null, test: 'ok', topics: ['recap'] });
  sub.options.applicationServerKey = null;
  server = { web: { publicKey: 'BAAA' }, fcm: null };
  localStorage.clear();
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: async () => registration, register: async () => registration, ready: Promise.resolve(registration) },
  });
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', Object.assign(class {}, { permission: 'default', requestPermission: vi.fn(async () => 'granted') }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('notifications push du navigateur', () => {
  it('active : permission, abonnement avec la clé du serveur, envoi au serveur, repère local', async () => {
    const push = await import('../src/data/push');
    expect(await push.pushAvailable('p1')).toBe(true);
    expect(await push.enablePush('p1')).toBe(true);
    expect(pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: expect.any(Uint8Array) });
    const put = calls.find((c) => c.method === 'PUT');
    expect(put).toEqual({
      path: '/profiles/p1/push',
      method: 'PUT',
      body: { kind: 'web', endpoint: sub.endpoint, keys: sub.toJSON().keys, topics: ['recap'], lang: expect.any(String) },
    });
    expect(push.pushOnHere('p1')).toBe(true);
    expect(push.pushOnHere('p2')).toBe(false);
  });

  it('serveur sans clés : rien n’est demandé à l’utilisateur', async () => {
    server = { web: null, fcm: null };
    const push = await import('../src/data/push');
    expect(await push.pushAvailable('p1')).toBe(false);
    expect(await push.enablePush('p1')).toBe('unavailable');
    expect(globalThis.Notification.requestPermission).not.toHaveBeenCalled();
  });

  it('permission refusée : pas d’abonnement', async () => {
    vi.stubGlobal('Notification', Object.assign(class {}, { permission: 'default', requestPermission: vi.fn(async () => 'denied') }));
    const push = await import('../src/data/push');
    expect(await push.enablePush('p1')).toBe('denied');
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(push.pushOnHere('p1')).toBe(false);
  });

  it('désactive pour ce profil sans désabonner le navigateur', async () => {
    const push = await import('../src/data/push');
    await push.enablePush('p1');
    await push.disablePush('p1');
    expect(calls.at(-1)).toEqual({ path: '/profiles/p1/push/remove', method: 'POST', body: { endpoint: sub.endpoint } });
    expect(sub.unsubscribe).not.toHaveBeenCalled();
    expect(push.pushOnHere('p1')).toBe(false);
  });

  it('renvoie l’abonnement au plus une fois par jour', async () => {
    const push = await import('../src/data/push');
    await push.enablePush('p1');
    const before = calls.filter((c) => c.method === 'PUT').length;
    await push.refreshPush('p1');
    expect(calls.filter((c) => c.method === 'PUT').length).toBe(before);
    localStorage.setItem('ls.push.refreshed.p1', String(Date.now() - 25 * 3600 * 1000));
    await push.refreshPush('p1');
    expect(calls.filter((c) => c.method === 'PUT').length).toBe(before + 1);
  });

  it('coque de bureau : aucune voie', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    const push = await import('../src/data/push');
    expect(await push.pushAvailable('p1')).toBe(false);
    expect(await push.enablePush('p1')).toBe('unsupported');
  });
});

describe('état, essai et erreurs (navigateur)', () => {
  it('envoie une notification d’essai et oublie un appareil que le serveur ne connaît plus', async () => {
    const push = await import('../src/data/push');
    expect(await push.sendTestPush('p1')).toBe('gone');
    await push.enablePush('p1');
    expect(await push.sendTestPush('p1')).toBe('ok');
    expect(calls.at(-1)).toEqual({ path: '/profiles/p1/push/test', method: 'POST', body: { endpoint: sub.endpoint } });
    reply.test = 'gone';
    expect(await push.sendTestPush('p1')).toBe('gone');
    expect(push.pushOnHere('p1')).toBe(false);
    reply.failing = '/test';
    expect(await push.sendTestPush('p1')).toBe('error');
  });

  it('état réel selon le serveur, repère local hors ligne', async () => {
    const push = await import('../src/data/push');
    expect(await push.pushStateHere('p1')).toBe(false);
    await push.enablePush('p1');
    expect(await push.pushStateHere('p1')).toBe(true);
    reply.topics = null;
    expect(await push.pushStateHere('p1')).toBe(false);
    expect(push.pushOnHere('p1')).toBe(false);
    localStorage.setItem('ls.push.on.p1', '1');
    reply.failing = '/lookup';
    expect(await push.pushStateHere('p1')).toBe(true);
  });

  it('refait l’abonnement fait avec une autre clé du serveur', async () => {
    current = sub;
    sub.options.applicationServerKey = new Uint8Array([1, 2, 3]).buffer;
    const push = await import('../src/data/push');
    expect(await push.enablePush('p1')).toBe(true);
    expect(sub.unsubscribe).toHaveBeenCalled();
    expect(pushManager.subscribe).toHaveBeenCalled();
  });

  it('erreurs : serveur injoignable, refus du navigateur, panne', async () => {
    let push = await import('../src/data/push');
    reply.failing = '/push';
    expect(await push.pushAvailable('p1')).toBe(false);
    expect(await push.enablePush('p1')).toBe('error');
    reply.failing = null;
    pushManager.subscribe.mockRejectedValueOnce(Object.assign(new Error('non'), { name: 'NotAllowedError' }));
    expect(await push.enablePush('p1')).toBe('denied');
    pushManager.subscribe.mockRejectedValueOnce(new Error('panne'));
    expect(await push.enablePush('p1')).toBe('error');
    vi.resetModules();
    push = await import('../src/data/push');
    expect(await push.pushAvailable('p1')).toBe(true);
  });

  it('renvoi quotidien : appareil désabonné entre-temps, le repère local est retiré', async () => {
    const push = await import('../src/data/push');
    localStorage.setItem('ls.push.on.p1', '1');
    await push.refreshPush('p1');
    expect(push.pushOnHere('p1')).toBe(false);
  });
});

describe('notifications push de l’app Android (FCM)', () => {
  const native = {
    register: vi.fn(async () => ({ token: 'fcm-token', granted: true })),
    token: vi.fn(async (): Promise<{ token: string | null; granted: boolean }> => ({ token: 'fcm-token', granted: true })),
  };
  beforeEach(() => {
    native.register.mockClear();
    vi.doMock('@capacitor/core', () => ({
      Capacitor: { isNativePlatform: () => true, isPluginAvailable: (name: string) => name === 'LaststreamPush' },
      registerPlugin: () => native,
    }));
    server = { web: null, fcm: { projectId: 'laststream', appId: 'app', apiKey: 'key', senderId: '1' } };
  });
  afterEach(() => {
    vi.doUnmock('@capacitor/core');
  });

  it('abonne avec le jeton de l’appareil, puis le retrouve, l’essaie et le retire', async () => {
    const push = await import('../src/data/push');
    expect(await push.pushAvailable('p1')).toBe(true);
    expect(await push.enablePush('p1')).toBe(true);
    expect(native.register).toHaveBeenCalledWith(server.fcm);
    expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ kind: 'fcm', endpoint: 'fcm-token', topics: ['recap'] });
    expect(await push.pushStateHere('p1')).toBe(true);
    expect(await push.sendTestPush('p1')).toBe('ok');
    await push.disablePush('p1');
    expect(calls.at(-1)).toEqual({ path: '/profiles/p1/push/remove', method: 'POST', body: { endpoint: 'fcm-token' } });
  });

  it('refus du système, serveur sans Firebase, appareil sans jeton', async () => {
    const push = await import('../src/data/push');
    native.register.mockResolvedValueOnce({ token: '', granted: false });
    expect(await push.enablePush('p1')).toBe('denied');
    native.register.mockRejectedValueOnce(Object.assign(new Error('absent'), { code: 'unavailable' }));
    expect(await push.enablePush('p1')).toBe('unsupported');
    server = { web: null, fcm: null };
    expect(await push.enablePush('p1')).toBe('unavailable');
    native.token.mockResolvedValueOnce({ token: null, granted: false });
    expect(await push.sendTestPush('p1')).toBe('gone');
    native.token.mockRejectedValueOnce(new Error('pont natif'));
    expect(await push.pushStateHere('p1')).toBe(false);
  });
});

describe('cas limites (navigateur)', () => {
  it('stockage local inaccessible : rien n’est retenu, rien ne plante', async () => {
    const push = await import('../src/data/push');
    const desc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => { throw new Error('bloqué'); } });
    try {
      expect(await push.enablePush('p1')).toBe(true);
      expect(push.pushOnHere('p1')).toBe(false);
    } finally {
      if (desc) Object.defineProperty(globalThis, 'localStorage', desc);
    }
  });

  it('service worker introuvable, et aucune voie : rien à retirer côté serveur', async () => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistration: async () => undefined, register: async () => undefined, ready: Promise.resolve(registration) },
    });
    let push = await import('../src/data/push');
    expect(await push.enablePush('p1')).toBe('unsupported');
    vi.resetModules();
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    push = await import('../src/data/push');
    localStorage.setItem('ls.push.on.p1', '1');
    await push.disablePush('p1');
    expect(calls.some((c) => c.path.endsWith('/remove'))).toBe(false);
    expect(push.pushOnHere('p1')).toBe(false);
  });
});
