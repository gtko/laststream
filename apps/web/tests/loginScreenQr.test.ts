// Écran de connexion : « Se connecter avec mon téléphone » (QR code) ; sur une TV, c'est la première vue proposée.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { reloadSettings, SETTINGS_STORAGE_KEY } from '../src/data/config';

const qr = vi.hoisted(() => ({
  qrLoginHTML: () => '<div data-qrl>QR</div>',
  mountQrLogin: vi.fn(),
}));
vi.mock('../src/ui/qrLogin', () => qr);

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const $ = (sel: string) => document.querySelector('#auth ' + sel) as HTMLElement | null;

let ui: typeof import('../src/ui/auth-ui.js');

beforeAll(async () => {
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ base: 'http://localhost:7000', config: 'x' }));
  reloadSettings();
  // Mode TV forcé avant le chargement de l'écran de connexion.
  localStorage.setItem('laststream.ui.tv', '1');
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'not_found' }), { status: 404 })));
  const { auth } = await import('../src/data/auth');
  auth.status = 'needs-login';
  ui = await import('../src/ui/auth-ui.js');
});

describe('connexion avec un téléphone', () => {
  it('sur une TV, la première vue est le QR code ; « Utiliser mon nom d’utilisateur » revient au formulaire', async () => {
    history.replaceState(null, '', '/');
    ui.readInviteFromLocation();
    ui.openLogin();
    await tick();
    expect($('h1')!.textContent).toBe('Connexion avec ton téléphone');
    expect(document.querySelector('#auth .auth-card')!.classList.contains('auth-qr')).toBe(true);
    expect($('[data-qrl-host]')!.textContent).toBe('QR');
    expect(qr.mountQrLogin).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe($('[data-auth-mode="login"]'));
    $('[data-auth-mode="login"]')!.click();
    expect($('h1')!.textContent).toBe('Connexion');
    expect($('#auth-form')).not.toBeNull();
  });

  it('depuis le formulaire, « Se connecter avec mon téléphone » ouvre le QR code ; la session reçue relance la suite', async () => {
    ui.openLogin();
    expect($('#auth-form')).not.toBeNull();
    $('[data-auth-mode="qr"]')!.click();
    await tick();
    expect($('h1')!.textContent).toBe('Connexion avec ton téléphone');
    const onSignedIn = qr.mountQrLogin.mock.calls.at(-1)![1] as () => void;
    // Toujours sans session : l'écran de connexion est réaffiché (route()).
    onSignedIn();
    expect($('h1')).not.toBeNull();
  });
});
