// Client des routes /user/device-login (data/deviceLoginApi.ts) : chemins, corps et session.
import { describe, expect, it, vi } from 'vitest';

const call = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../src/data/userApi', async (orig) => ({ ...(await orig<object>()), call }));
const api = await import('../src/data/deviceLoginApi');

describe('API de connexion par QR code', () => {
  it('appareil : création (avec ou sans nom), interrogation et abandon sans session', async () => {
    await api.startDeviceLogin('TV LG');
    await api.startDeviceLogin();
    await api.pollDeviceLogin('secret');
    await api.cancelDeviceLogin('secret');
    expect(call.mock.calls).toEqual([
      ['/device-login', { method: 'POST', body: { name: 'TV LG' }, anonymous: true }],
      ['/device-login', { method: 'POST', body: {}, anonymous: true }],
      ['/device-login/poll', { method: 'POST', body: { poll: 'secret' }, anonymous: true }],
      ['/device-login/cancel', { method: 'POST', body: { poll: 'secret' }, anonymous: true }],
    ]);
  });

  it('téléphone : lecture, validation et refus avec la session', async () => {
    call.mockClear();
    await api.deviceLoginInfo('ABCD EFGH');
    await api.approveDeviceLogin('ABCDEFGH');
    await api.denyDeviceLogin('ABCDEFGH');
    expect(call.mock.calls).toEqual([
      ['/device-login/code/ABCD%20EFGH'],
      ['/device-login/approve', { method: 'POST', body: { code: 'ABCDEFGH' } }],
      ['/device-login/deny', { method: 'POST', body: { code: 'ABCDEFGH' } }],
    ]);
  });
});
