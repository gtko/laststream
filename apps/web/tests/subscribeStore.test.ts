// Version Google Play (LaststreamStore/play) : l'écran d'abonnement n'affiche ni prix ni bouton de paiement.
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/data/userApi', async (orig) => ({
  ...(await orig<typeof import('../src/data/userApi')>()),
  billing: vi.fn(async () => ({ enabled: true, access: false, canManage: true, hasCustomer: true, price: { amount: 2400, currency: 'eur', interval: 'year' } })),
}));

afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });

async function render(ua: string) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
  const { mountSubscribe } = await import('../src/ui/subscribe-ui.js');
  const root = document.createElement('div');
  document.body.append(root);
  await mountSubscribe(root);
  return root;
}

describe('écran d’abonnement', () => {
  it('version Play : constat sans prix, sans paiement ni portail', async () => {
    const root = await render('Mozilla/5.0 (Linux; Android 16) LaststreamStore/play');
    expect(root.querySelector('[data-sub-checkout]')).toBeNull();
    expect(root.querySelector('[data-sub-portal]')).toBeNull();
    expect(root.textContent).not.toMatch(/€/);
    expect(root.querySelector('[data-sub-check]')).not.toBeNull();
    expect(root.querySelector('[data-auth-signout]')).not.toBeNull();
  });

  it('ailleurs : bouton de paiement avec le prix', async () => {
    const root = await render('Mozilla/5.0 (Linux; Android 16)');
    expect(root.querySelector('[data-sub-checkout]')).not.toBeNull();
    expect(root.textContent).toMatch(/24/);
  });
});
