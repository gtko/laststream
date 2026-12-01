import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Notifications push (LAST-1701) : abonnement de l'appareil pour un profil, côté navigateur (Web Push). */

const calls: Array<{ path: string; method: string; body?: unknown }> = [];
let server: { web: { publicKey: string } | null; fcm: null } = { web: { publicKey: 'BAAA' }, fcm: null };

vi.mock('../src/data/userApi', () => ({
  call: vi.fn(async (path: string, o: { method?: string; body?: unknown } = {}) => {
    calls.push({ path, method: o.method ?? 'GET', body: o.body });
    if (path.endsWith('/push') && (o.method ?? 'GET') === 'GET') return server;
    if (path.endsWith('/lookup')) return { topics: ['recap'] };
    if (path.endsWith('/test')) return { result: 'ok' };
    return { topics: ['recap'] };
  }),
}));

const sub = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
  options: { applicationServerKey: null },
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
