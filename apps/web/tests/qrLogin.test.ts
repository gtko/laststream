// Connexion par QR code, côté appareil à connecter (ui/qrLogin.ts) et client de l'API (data/deviceLoginApi.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UserApiError } from '../src/data/userApi';

const api = vi.hoisted(() => ({
  startDeviceLogin: vi.fn(),
  pollDeviceLogin: vi.fn(),
  cancelDeviceLogin: vi.fn(async () => undefined),
}));
const signIn = vi.hoisted(() => vi.fn(async () => 'ready'));
vi.mock('../src/data/deviceLoginApi', () => api);
vi.mock('../src/data/auth', () => ({ signInWithDevice: signIn }));
vi.mock('../src/data/config', async (orig) => ({ ...(await orig<object>()), requireBase: () => 'https://app.example/' }));

const { approveUrl, deviceHint, mountQrLogin, qrLoginHTML } = await import('../src/ui/qrLogin');

const req = (code = 'ABCD-EFGH', ms = 600_000) => ({ code, poll: 'p'.repeat(43), expiresAt: new Date(Date.now() + ms).toISOString(), interval: 2 });
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

let host: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  host = document.createElement('div');
  host.innerHTML = qrLoginHTML();
  document.body.appendChild(host);
  for (const f of [...Object.values(api), signIn]) f.mockReset();
  api.cancelDeviceLogin.mockResolvedValue(undefined);
  signIn.mockResolvedValue('ready');
});
afterEach(() => { host.remove(); vi.useRealTimers(); });

const code = () => host.querySelector('[data-qrl-code]')!.textContent;
const status = () => host.querySelector('[data-qrl-status]')!.textContent;

describe('connexion par QR code (appareil)', () => {
  it('adresse du QR code : la page « Connecter un appareil » avec le code sans tiret', () => {
    expect(approveUrl('https://app.example//', 'ABCD-EFGH')).toBe('https://app.example/#/appareil/ABCDEFGH');
  });

  it('affiche le QR code et le code, attend le téléphone, puis ouvre la session reçue', async () => {
    api.startDeviceLogin.mockResolvedValueOnce(req());
    api.pollDeviceLogin.mockResolvedValueOnce({ status: 'pending' }).mockResolvedValueOnce({ status: 'approved', token: 't', expiresAt: 'x', profileId: null });
    const done = vi.fn();
    mountQrLogin(host, done);
    await flush();
    expect(host.querySelector('[data-qrl-qr] svg')).not.toBeNull();
    expect(code()).toBe('ABCD-EFGH');
    expect(status()).toBe('En attente de ton téléphone…');
    await vi.advanceTimersByTimeAsync(2000);
    expect(api.pollDeviceLogin).toHaveBeenCalledTimes(1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    await flush();
    expect(signIn).toHaveBeenCalledWith({ status: 'approved', token: 't', expiresAt: 'x', profileId: null });
    expect(done).toHaveBeenCalledWith('ready');
    // Plus d'interrogation après la connexion.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(api.pollDeviceLogin).toHaveBeenCalledTimes(2);
  });

  it('code refusé ou échu : un nouveau code s’affiche', async () => {
    api.startDeviceLogin.mockResolvedValueOnce(req('AAAA-AAAA')).mockResolvedValueOnce(req('BBBB-BBBB'));
    api.pollDeviceLogin.mockRejectedValueOnce(new UserApiError(410, 'code_expired'));
    mountQrLogin(host, vi.fn());
    await flush();
    expect(code()).toBe('AAAA-AAAA');
    await vi.advanceTimersByTimeAsync(2000);
    await flush();
    expect(code()).toBe('BBBB-BBBB');
  });

  it('renouvelle le code juste avant son échéance', async () => {
    api.startDeviceLogin.mockResolvedValueOnce(req('AAAA-AAAA', 6000)).mockResolvedValueOnce(req('CCCC-CCCC'));
    api.pollDeviceLogin.mockResolvedValue({ status: 'pending' });
    mountQrLogin(host, vi.fn());
    await flush();
    await vi.advanceTimersByTimeAsync(2000);
    await flush();
    expect(api.cancelDeviceLogin).toHaveBeenCalledWith('p'.repeat(43));
    expect(code()).toBe('CCCC-CCCC');
  });

  it('serveur injoignable : nouvel essai plus tard (création et interrogation)', async () => {
    api.startDeviceLogin.mockRejectedValueOnce(new UserApiError(0, 'network')).mockResolvedValueOnce(req());
    api.pollDeviceLogin.mockRejectedValueOnce(new UserApiError(503, 'busy')).mockResolvedValue({ status: 'pending' });
    mountQrLogin(host, vi.fn());
    await flush();
    expect(status()).toBe('Serveur injoignable, nouvel essai dans un instant…');
    await vi.advanceTimersByTimeAsync(5000);
    expect(code()).toBe('ABCD-EFGH');
    await vi.advanceTimersByTimeAsync(2000);
    expect(api.pollDeviceLogin).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(api.pollDeviceLogin).toHaveBeenCalledTimes(2);
  });

  it('limite atteinte : attend le délai demandé par le serveur', async () => {
    api.startDeviceLogin.mockRejectedValueOnce(new UserApiError(429, 'rate_limited', { retryAfterSec: 30 })).mockResolvedValueOnce(req());
    mountQrLogin(host, vi.fn());
    await flush();
    await vi.advanceTimersByTimeAsync(29_000);
    expect(api.startDeviceLogin).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(api.startDeviceLogin).toHaveBeenCalledTimes(2);
  });

  it('serveur sans la fonction : invite à utiliser le mot de passe, sans réessayer', async () => {
    api.startDeviceLogin.mockRejectedValue(new UserApiError(404, 'not_found'));
    mountQrLogin(host, vi.fn());
    await flush();
    expect(status()).toContain('n’est pas disponible sur ce serveur');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.startDeviceLogin).toHaveBeenCalledTimes(1);
  });

  it('vue fermée : la demande en cours est abandonnée et plus rien n’est interrogé', async () => {
    api.startDeviceLogin.mockResolvedValueOnce(req());
    api.pollDeviceLogin.mockResolvedValue({ status: 'pending' });
    mountQrLogin(host, vi.fn());
    await flush();
    host.remove();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(api.pollDeviceLogin).not.toHaveBeenCalled();
    expect(api.cancelDeviceLogin).toHaveBeenCalledTimes(1);
  });

  it('vue fermée pendant la création : la demande créée est abandonnée aussitôt', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    api.startDeviceLogin.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    mountQrLogin(host, vi.fn());
    host.remove();
    resolve(req());
    await flush();
    expect(api.cancelDeviceLogin).toHaveBeenCalledWith('p'.repeat(43));
  });

  it('nom donné au téléphone : « TV LG » sur webOS, « TV » sur une autre TV, rien ailleurs', () => {
    expect(deviceHint()).toBeUndefined();
    localStorage.setItem('laststream.ui.tv', '1');
    expect(deviceHint()).toBe('TV');
    localStorage.removeItem('laststream.ui.tv');
    const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Web0S; Linux/SmartTV)');
    expect(deviceHint()).toBe('TV LG');
    ua.mockRestore();
  });
});
