import { describe, expect, it } from 'vitest';
import { openUserDb } from '../src/platform/node/user-db.js';
import { DEVICE_LOGIN_MIGRATION } from '../src/user/device-login/migration.js';
import { registerDeviceLoginRoutes } from '../src/user/device-login/routes.js';
import { DeviceLoginStore } from '../src/user/device-login/store.js';

/** Store des demandes de connexion par QR code : purge, validation unique, récupération unique, refus, cascade du compte. */

const NOW = Date.UTC(2026, 11, 10, 20);
const MIN = 60_000;

function seeded() {
  const db = openUserDb(':memory:');
  db.exec("INSERT INTO accounts (id, username, password_hash, is_owner, created_at) VALUES ('a1', 'alice', 'h', 1, '2026-01-01')");
  const store = new DeviceLoginStore(db);
  const add = (n: string, now = NOW) => store.createRequest({ id: n, codeHash: 'c' + n, pollHash: 'p' + n, device: 'TV', now, expiresAt: now + 10 * MIN });
  return { db, store, add };
}

describe('DeviceLoginStore', () => {
  it('migration 48, routes exportées', () => {
    expect(DEVICE_LOGIN_MIGRATION.version).toBe(48);
    expect(typeof registerDeviceLoginRoutes).toBe('function');
  });

  it('création, lecture par code, validation puis récupération unique', () => {
    const { store, add } = seeded();
    expect(add('1')).toBe(true);
    expect(store.findByCode('c1')).toEqual({ device: 'TV', expiresAt: NOW + 10 * MIN, accountId: null });
    expect(store.takeRequest('p1')).toEqual({ found: true, expiresAt: NOW + 10 * MIN, accountId: null });
    expect(store.approveRequest('c1', 'a1', null, NOW + MIN)).toBe('ok');
    expect(store.approveRequest('c1', 'a1', null, NOW + MIN)).toBe('already');
    expect(store.takeRequest('p1')).toEqual({ found: true, expiresAt: NOW + 10 * MIN, accountId: 'a1', profileId: null });
    expect(store.takeRequest('p1')).toEqual({ found: false });
    expect(store.findByCode('c1')).toBeUndefined();
  });

  it('inconnue, échue, refusée, abandonnée', () => {
    const { store, add } = seeded();
    add('1');
    add('2');
    add('3');
    expect(store.approveRequest('zz', 'a1', null, NOW)).toBe('unknown');
    expect(store.approveRequest('c1', 'a1', null, NOW + 10 * MIN)).toBe('expired');
    expect(store.denyRequest('c2')).toBe(true);
    expect(store.denyRequest('c2')).toBe(false);
    store.cancelRequest('p3');
    expect(store.findByCode('c3')).toBeUndefined();
  });

  it('une nouvelle demande purge les échues', () => {
    const { store, add } = seeded();
    add('1');
    add('2', NOW + 11 * MIN);
    expect(store.findByCode('c1')).toBeUndefined();
    expect(store.findByCode('c2')).toBeDefined();
  });

  it('demande validée effacée avec le compte', () => {
    const { db, store, add } = seeded();
    add('1');
    store.approveRequest('c1', 'a1', null, NOW);
    db.exec("DELETE FROM accounts WHERE id = 'a1'");
    expect(store.takeRequest('p1')).toEqual({ found: false });
  });
});
