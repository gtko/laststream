import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/** Réglages > Profil et compte : carte « Notifications » de cet appareil (LAST-1701, ui/settings-push.ts). */

const push = {
  available: true,
  on: false,
  enable: vi.fn(async (): Promise<true | 'denied' | 'error'> => true),
  disable: vi.fn(async () => undefined),
  test: vi.fn(async (): Promise<'ok' | 'gone' | 'error'> => 'ok'),
};

vi.mock('../src/data/auth', () => ({
  auth: { profile: { id: 'p1' } },
  isKidProfile: () => false,
  isServerMode: () => true,
}));
vi.mock('../src/data/push', () => ({
  pushAvailable: async () => push.available,
  pushStateHere: async () => push.on,
  pushBlocked: () => false,
  enablePush: push.enable,
  disablePush: push.disable,
  sendTestPush: push.test,
}));

let mod: typeof import('../src/ui/settings-push');
const settle = () => new Promise((r) => setTimeout(r, 0));
const slot = () => document.querySelector('[data-push-slot]') as HTMLElement;
const message = () => slot().querySelector('[data-push-msg]')?.textContent ?? '';
const testButton = () => slot().querySelector<HTMLButtonElement>('[data-push-test]');

beforeAll(async () => {
  document.body.innerHTML = '<div id="detail"><div data-push-slot></div></div><div id="modal"><div class="modal"></div></div>';
  mod = await import('../src/ui/settings-push');
});

beforeEach(() => {
  slot().innerHTML = '';
  push.available = true;
  push.on = false;
  vi.clearAllMocks();
});

describe('carte des notifications push', () => {
  it('reste absente quand l’appareil ou le serveur n’ont pas de voie de push', async () => {
    push.available = false;
    await mod.mountPushCard();
    expect(slot().innerHTML).toBe('');
  });

  it('affiche l’interrupteur, et l’essai seulement une fois abonné', async () => {
    await mod.mountPushCard();
    expect(slot().querySelector('[data-set-pref="push-recap"]')).not.toBeNull();
    expect(testButton()).toBeNull();
    push.on = true;
    await mod.mountPushCard();
    expect(testButton()).not.toBeNull();
  });

  it('abonne l’appareil, ou explique le refus et revient en arrière', async () => {
    await mod.togglePush(true);
    expect(push.enable).toHaveBeenCalledWith('p1');
    expect(testButton()).not.toBeNull();
    push.enable.mockResolvedValueOnce('denied');
    await mod.togglePush(true);
    expect(testButton()).toBeNull();
    expect(message()).toMatch(/refusées/);
  });

  it('désabonne, et garde l’interrupteur allumé si le serveur ne répond pas', async () => {
    await mod.togglePush(false);
    expect(push.disable).toHaveBeenCalledWith('p1');
    expect(testButton()).toBeNull();
    push.disable.mockRejectedValueOnce(new Error('réseau'));
    await mod.togglePush(false);
    expect(testButton()).not.toBeNull();
  });

  it('envoie une notification d’essai, et propose de réactiver un appareil oublié', async () => {
    push.on = true;
    await mod.mountPushCard();
    testButton()?.click();
    await settle();
    expect(push.test).toHaveBeenCalledWith('p1');
    expect(message()).toMatch(/Envoyée/);
    push.test.mockResolvedValueOnce('gone');
    testButton()?.click();
    await settle();
    expect(testButton()).toBeNull();
    expect(message()).toMatch(/n’est plus abonné/);
    await mod.mountPushCard();
    push.test.mockResolvedValueOnce('error');
    testButton()?.click();
    await settle();
    expect(message()).toMatch(/Impossible pour le moment/);
  });
});
