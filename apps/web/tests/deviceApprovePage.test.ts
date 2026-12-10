// Page « Connecter un appareil » (#/appareil, ui/deviceApprove.ts) : ouverte par le routeur, code du QR code ou saisi,
// Connecter / Ce n'est pas moi, erreurs ; refusée au profil enfant.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { UserApiError } from '../src/data/userApi';

const api = vi.hoisted(() => ({
  deviceLoginInfo: vi.fn(),
  approveDeviceLogin: vi.fn(async () => undefined),
  denyDeviceLogin: vi.fn(async () => undefined),
}));
vi.mock('../src/data/deviceLoginApi', () => api);

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const $ = (sel: string) => document.querySelector('#detail ' + sel) as HTMLElement | null;
const text = () => $('[data-dva-body]')?.textContent ?? '';

let router: { route: () => void; parseRoute: () => { kind: string; code?: string } | null };
let auth: { status: string; username: string; profile: unknown };

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
  window.scrollTo = () => undefined;
  router = (await import('../src/ui/router.js')) as never;
  ({ auth } = (await import('../src/data/auth')) as never);
});

const asProfile = (kid: boolean) => {
  auth.status = 'ready';
  auth.username = 'alice';
  auth.profile = { id: 'p1', name: 'Alice', isKid: kid, kidMaxAge: kid ? 10 : null, hasPin: false, allowedCatalogs: [], isAdminProfile: true };
};

async function open(hash: string): Promise<void> {
  location.hash = hash;
  router.route();
  await settle(150);
}

beforeEach(() => {
  asProfile(false);
  api.deviceLoginInfo.mockReset();
  api.approveDeviceLogin.mockReset();
  api.denyDeviceLogin.mockReset();
});

describe('connecter un appareil (téléphone)', () => {
  it('route : #/appareil et #/appareil/<code> ; absente pour un profil enfant', () => {
    location.hash = '#/appareil';
    expect(router.parseRoute()).toEqual({ kind: 'device', code: '' });
    location.hash = '#/appareil/abcd-efgh';
    expect(router.parseRoute()).toEqual({ kind: 'device', code: 'abcd-efgh' });
    asProfile(true);
    expect(router.parseRoute()).toBeNull();
  });

  it('lien du QR code : montre l’appareil et le compte, « Connecter » valide', async () => {
    api.deviceLoginInfo.mockResolvedValueOnce({ device: 'TV <LG>', state: 'pending', expiresAt: '' });
    await open('#/appareil/ABCDEFGH');
    expect($('h1')!.textContent).toBe('Connecter un appareil');
    expect(api.deviceLoginInfo).toHaveBeenCalledWith('ABCDEFGH');
    expect(text()).toContain('TV <LG> demande à se connecter à ton compte alice.');
    expect(text()).toContain('ABCD-EFGH');
    $('[data-dva-approve]')!.click();
    await settle();
    expect(api.approveDeviceLogin).toHaveBeenCalledWith('ABCDEFGH');
    expect(text()).toContain('C’est fait : TV <LG> est connecté.');
  });

  it('« Ce n’est pas moi » refuse la demande, puis propose un autre code', async () => {
    api.deviceLoginInfo.mockResolvedValueOnce({ device: 'TV', state: 'pending', expiresAt: '' });
    api.denyDeviceLogin.mockRejectedValueOnce(new UserApiError(404, 'code_invalid'));
    await open('#/appareil/ABCDEFGH');
    $('[data-dva-deny]')!.click();
    await settle();
    expect(api.denyDeviceLogin).toHaveBeenCalledWith('ABCDEFGH');
    expect(text()).toContain('Demande refusée');
    $('[data-dva-again]')!.click();
    expect($('#dva-code')).not.toBeNull();
  });

  it('déjà validé : directement « C’est fait »', async () => {
    api.deviceLoginInfo.mockResolvedValueOnce({ device: 'TV', state: 'approved', expiresAt: '' });
    await open('#/appareil/ABCDEFGH');
    expect(text()).toContain('C’est fait');
  });

  it('saisie : code mal formé refusé sur place, code valable vérifié auprès du serveur', async () => {
    await open('#/appareil');
    const input = $('#dva-code') as HTMLInputElement;
    input.value = 'abc';
    ($('[data-dva-form]') as HTMLFormElement).requestSubmit();
    expect(text()).toContain('Le code compte 8 lettres ou chiffres');
    expect(api.deviceLoginInfo).not.toHaveBeenCalled();
    api.deviceLoginInfo.mockRejectedValueOnce(new UserApiError(404, 'code_invalid'));
    ($('#dva-code') as HTMLInputElement).value = 'wxyz 2345';
    ($('[data-dva-form]') as HTMLFormElement).requestSubmit();
    await settle();
    expect(api.deviceLoginInfo).toHaveBeenCalledWith('WXYZ2345');
    expect(text()).toContain('Ce code ne correspond à aucun appareil.');
    expect(($('#dva-code') as HTMLInputElement).value).toBe('WXYZ-2345');
  });

  it('validation refusée par le serveur (code expiré entre-temps) : message et nouvelle saisie', async () => {
    api.deviceLoginInfo.mockResolvedValueOnce({ device: 'TV', state: 'pending', expiresAt: '' });
    api.approveDeviceLogin.mockRejectedValueOnce(new UserApiError(410, 'code_expired'));
    await open('#/appareil/ABCDEFGH');
    $('[data-dva-approve]')!.click();
    await settle();
    expect(text()).toContain('Ce code a expiré.');
  });

  it('messages d’erreur', async () => {
    const { codeErrorText, cleanCode } = await import('../src/ui/deviceApprove');
    expect(codeErrorText(new UserApiError(409, 'code_used'))).toBe('Cet appareil est déjà connecté.');
    expect(codeErrorText(new UserApiError(429, 'rate_limited'))).toContain('Trop d’essais');
    expect(codeErrorText(new UserApiError(0, 'network'))).toContain('Serveur injoignable');
    expect(codeErrorText(new Error('x'))).toBe('Une erreur est survenue.');
    expect(cleanCode(' abcd-efgh ')).toBe('ABCDEFGH');
    expect(cleanCode('ABCD-EFG0')).toBeNull();
  });
});
