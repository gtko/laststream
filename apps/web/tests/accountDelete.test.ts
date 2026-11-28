// Suppression du compte par son titulaire : mot de passe exigé, erreur affichée, déconnexion locale après succès.
import { afterEach, describe, expect, it, vi } from 'vitest';

const del = vi.fn();
const signOut = vi.fn(async (_s: boolean) => undefined);
vi.mock('../src/data/userApi', async (orig) => ({ ...(await orig<typeof import('../src/data/userApi')>()), deleteAccount: (p: string) => del(p) }));
vi.mock('../src/data/auth', async (orig) => ({ ...(await orig<typeof import('../src/data/auth')>()), signOut: (s: boolean) => signOut(s) }));

afterEach(() => { vi.clearAllMocks(); document.body.innerHTML = ''; });

async function open() {
  const { openAccountDelete } = await import('../src/ui/account-delete.js');
  const row = document.createElement('div');
  document.body.append(row);
  openAccountDelete(row);
  const form = document.querySelector('[data-del-form]') as HTMLFormElement;
  (form.querySelector('[data-del-pw]') as HTMLInputElement).value = 'secret';
  return form;
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('suppression du compte', () => {
  it('mot de passe faux : message, pas de déconnexion', async () => {
    const { UserApiError } = await import('../src/data/userApi');
    del.mockRejectedValueOnce(new UserApiError(403, 'invalid_password'));
    const form = await open();
    form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await flush();
    expect(del).toHaveBeenCalledWith('secret');
    expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/incorrect/);
    expect(signOut).not.toHaveBeenCalled();
  });

  it('succès : déconnexion locale sans appeler /logout', async () => {
    del.mockResolvedValueOnce(undefined);
    const reload = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, reload, hash: '' } as Location);
    const form = await open();
    form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await flush(); await flush();
    expect(signOut).toHaveBeenCalledWith(true);
  });
});
