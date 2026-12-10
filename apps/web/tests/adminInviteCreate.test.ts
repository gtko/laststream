// Console d'administration, Invitations › « Créer une invitation » : lien de l'administration créé, affiché, copiable ;
// billets ajoutés au compte de l'administrateur, plafonnés à 100.
import { beforeEach, describe, expect, it, vi } from 'vitest';

// `dom.js` (toast) lit la page à l'import : on pose le squelette minimal avant de charger le module.
document.body.innerHTML = '<div id="app"></div><div id="detail" hidden></div><div id="modal" hidden><div class="modal"><div id="modal-body"></div></div><button id="modal-close"></button></div><div id="toast"></div>';

const api = vi.hoisted(() => ({
  createAdminInvite: vi.fn(),
  adminMe: vi.fn(),
  getAccount: vi.fn(),
  setInviteQuota: vi.fn(),
}));
vi.mock('../src/data/adminApi', () => api);

const { bindCreateInvite, createCardHTML } = await import('../src/ui/admin/invite-create');

function mount() {
  const root = document.createElement('div');
  const ctx = { paint: () => { root.innerHTML = createCardHTML(); bindCreateInvite(root, ctx); }, refresh: vi.fn() };
  ctx.paint();
  return { root, ctx };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('créer une invitation depuis l’administration', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('le bouton crée un lien, l’affiche en lecture seule et rafraîchit la liste', async () => {
    api.createAdminInvite.mockResolvedValue({ id: 'i1', code: 'abcd1234', url: 'https://laststream.app/?invite=abcd1234' });
    const { root, ctx } = mount();
    expect(root.querySelector('[data-adm-newinv]')).not.toBeNull();
    expect(root.querySelector('input[readonly]')).toBeNull();
    (root.querySelector('[data-adm-newinv]') as HTMLButtonElement).click();
    await flush(); await flush();
    expect(api.createAdminInvite).toHaveBeenCalledTimes(1);
    expect((root.querySelector('input[readonly]') as HTMLInputElement).value).toBe('https://laststream.app/?invite=abcd1234');
    expect(root.querySelector('[data-adm-copyinv="0"]')).not.toBeNull();
    expect(ctx.refresh).toHaveBeenCalledWith(true);
  });

  it('+5 billets sur le compte de l’administrateur, sans dépasser 100', async () => {
    api.adminMe.mockResolvedValue({ account: { id: 'me', username: 'gregoire' }, elevationTtlSec: 600 });
    api.getAccount.mockResolvedValue({ account: { inviteQuota: 4 } });
    api.setInviteQuota.mockResolvedValue({});
    const { root } = mount();
    (root.querySelector('[data-adm-mytickets]') as HTMLButtonElement).click();
    await flush(); await flush();
    expect(api.setInviteQuota).toHaveBeenCalledWith('me', 9);

    api.setInviteQuota.mockClear();
    api.getAccount.mockResolvedValue({ account: { inviteQuota: 98 } });
    (root.querySelector('[data-adm-mytickets]') as HTMLButtonElement).click();
    await flush(); await flush();
    expect(api.setInviteQuota).toHaveBeenCalledWith('me', 100);

    api.setInviteQuota.mockClear();
    api.getAccount.mockResolvedValue({ account: { inviteQuota: 100 } });
    (root.querySelector('[data-adm-mytickets]') as HTMLButtonElement).click();
    await flush(); await flush();
    expect(api.setInviteQuota).not.toHaveBeenCalled();
  });
});
