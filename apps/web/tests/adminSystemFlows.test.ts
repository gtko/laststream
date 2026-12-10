// Console d'administration, espace Système : enregistrement des réglages, clés bêta, annonces (création, activation,
// suppression), journal d'audit (filtre, pagination) et chargement des sections. API et confirmations simulées.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { api, confirm } = vi.hoisted(() => ({
  api: {
    getSettings: vi.fn(), putSettings: vi.fn(), listBetaKeys: vi.fn(), deleteBetaKey: vi.fn(), listAnnouncements: vi.fn(),
    createAnnouncement: vi.fn(), updateAnnouncement: vi.fn(), deleteAnnouncement: vi.fn(), listAudit: vi.fn(),
  },
  confirm: vi.fn(),
}));
vi.mock('../src/data/adminApi', async (orig) => ({ ...(await orig<typeof import('../src/data/adminApi')>()), ...api }));
vi.mock('../src/ui/admin-dialog', () => ({ confirmDialog: confirm }));

document.body.innerHTML = '<div id="app"></div><div id="detail" hidden></div><div id="modal" hidden><div class="modal"><div id="modal-body"></div></div><button id="modal-close"></button></div><div id="toast"></div>';
const { systemSections } = await import('../src/ui/admin/system');
const { CursorPager } = await import('../src/data/adminModel');

const ready = <T>(value: T) => ({ status: 'ready', error: '', value });
const flush = () => new Promise((r) => setTimeout(r, 0));

function makeCtx() {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const S = {
    settings: ready({ inviteDefaultQuota: 3, invitesOpen: true, betaKeyStock: 10, maintenance: { enabled: false, message: '' } }),
    betaKeys: ready({ keys: [{ emailKey: 'k1', email: 'a@b.c', createdAt: '2026-10-01T00:00:00Z', usedAt: null, status: 'used' as const, guards: 2 }], waiting: 4 }),
    announcements: ready({ announcements: [{ id: 'a1', title: 'Info', message: 'Texte', level: 'info' as const, startsAt: null, endsAt: null, active: true, createdAt: '', updatedAt: '' }] }),
    audit: ready({ entries: [{ id: 'e1', at: '2026-10-01T00:00:00Z', actor: 'moi', action: 'settings.put', detail: { a: 1 } }], nextBefore: 'c2' }),
    annEdit: null as string | null,
    auditAction: '',
    auditPager: new CursorPager(),
  };
  const ctx = {
    S,
    paint: vi.fn(() => {
      const sec = systemSections.find((s) => root.dataset.sec === s.id);
      if (sec) { root.innerHTML = sec.render(S as never); sec.bind(root, ctx as never); }
    }),
    isCurrent: () => true,
    refresh: vi.fn(),
    fetch: vi.fn((_key: string, fn: () => Promise<unknown>) => fn()),
  };
  const show = (id: string) => { root.dataset.sec = id; ctx.paint(); };
  return { root, S, ctx, show };
}

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset();
  confirm.mockReset();
  document.querySelectorAll('body > div:not([id])').forEach((el) => el.remove());
});

describe('réglages du serveur', () => {
  it('enregistre le quota et la maintenance après confirmation', async () => {
    const { root, S, show } = makeCtx();
    show('settings');
    const form = root.querySelector<HTMLFormElement>('#adm-settings')!;
    (form.elements.namedItem('quota') as HTMLInputElement).value = '5';
    (form.elements.namedItem('maintenance') as HTMLElement).setAttribute('aria-checked', 'true');
    (form.elements.namedItem('message') as HTMLTextAreaElement).value = 'Pause';
    confirm.mockResolvedValue(true);
    api.putSettings.mockResolvedValue(undefined);
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush(); await flush();
    expect(api.putSettings).toHaveBeenCalledWith({ inviteDefaultQuota: 5, maintenance: { enabled: true, message: 'Pause' } });
    expect(S.settings.value.maintenance.enabled).toBe(true);
  });

  it('refuse un quota hors bornes, et ne fait rien sans changement', async () => {
    const { root, show } = makeCtx();
    show('settings');
    const form = root.querySelector<HTMLFormElement>('#adm-settings')!;
    (form.elements.namedItem('quota') as HTMLInputElement).value = '500';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(root.querySelector('#adm-settings-msg')!.textContent).toMatch(/0 à 100/);
    (form.elements.namedItem('quota') as HTMLInputElement).value = '3';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(root.querySelector('#adm-settings-msg')!.textContent).toBe('Rien à enregistrer.');
    expect(api.putSettings).not.toHaveBeenCalled();
  });
});

describe('clés bêta', () => {
  it('liste d’attente, puis effacement confirmé et rechargement', async () => {
    const { root, show } = makeCtx();
    show('beta');
    expect(root.textContent).toContain('4 adresse(s) en liste d’attente.');
    confirm.mockResolvedValue(true);
    api.deleteBetaKey.mockResolvedValue(undefined);
    api.listBetaKeys.mockResolvedValue({ keys: [], waiting: 0 });
    root.querySelector<HTMLElement>('[data-adm-betadel="k1"]')!.click();
    await flush(); await flush(); await flush();
    expect(api.deleteBetaKey).toHaveBeenCalledWith('k1');
    expect(api.listBetaKeys).toHaveBeenCalled();
  });
});

describe('annonces', () => {
  it('nouvelle annonce : formulaire, enregistrement, puis liste rechargée', async () => {
    const { root, S, show } = makeCtx();
    show('announcements');
    root.querySelector<HTMLElement>('[data-adm-annnew]')!.click();
    expect(S.annEdit).toBe('new');
    const form = root.querySelector<HTMLFormElement>('#adm-ann-form')!;
    (form.elements.namedItem('title') as HTMLInputElement).value = 'Coupure';
    (form.elements.namedItem('message') as HTMLTextAreaElement).value = 'Ce soir';
    api.createAnnouncement.mockResolvedValue({});
    api.listAnnouncements.mockResolvedValue({ announcements: [] });
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush(); await flush(); await flush();
    expect(api.createAnnouncement).toHaveBeenCalledWith(expect.objectContaining({ title: 'Coupure', message: 'Ce soir', level: 'info' }));
    expect(S.annEdit).toBeNull();
  });

  it('formulaire invalide : message, rien n’est envoyé ; Annuler ferme', async () => {
    const { root, S, show } = makeCtx();
    show('announcements');
    root.querySelector<HTMLElement>('[data-adm-annedit="a1"]')!.click();
    const form = root.querySelector<HTMLFormElement>('#adm-ann-form')!;
    (form.elements.namedItem('title') as HTMLInputElement).value = '';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(root.querySelector('#adm-ann-msg')!.textContent).toMatch(/titre/);
    root.querySelector<HTMLElement>('[data-adm-annclose]')!.click();
    expect(S.annEdit).toBeNull();
  });

  it('désactiver et supprimer', async () => {
    const { root, show } = makeCtx();
    show('announcements');
    api.updateAnnouncement.mockResolvedValue({});
    api.listAnnouncements.mockResolvedValue({ announcements: [] });
    root.querySelector<HTMLElement>('[data-adm-anntoggle="a1"]')!.click();
    await flush(); await flush();
    expect(api.updateAnnouncement).toHaveBeenCalledWith('a1', { active: false });
    show('announcements');
    confirm.mockResolvedValue(true);
    api.deleteAnnouncement.mockResolvedValue(undefined);
    root.querySelector<HTMLElement>('[data-adm-anndel]')?.click();
    await flush(); await flush();
  });
});

describe('journal d’audit', () => {
  it('filtre par action, page suivante, et chargement des sections', async () => {
    const { root, S, ctx, show } = makeCtx();
    show('audit');
    expect(root.textContent).toContain('{"a":1}');
    const form = root.querySelector<HTMLFormElement>('[data-adm-auditform]')!;
    (form.elements.namedItem('action') as HTMLInputElement).value = ' elevate ';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(S.auditAction).toBe('elevate');
    expect(ctx.refresh).toHaveBeenCalledWith(false);
    root.querySelector<HTMLElement>('[data-adm-page="audit:next"]')!.click();
    expect(S.auditPager.cursor).toBe('c2');
    api.getSettings.mockResolvedValue({});
    api.listBetaKeys.mockResolvedValue({ keys: [], waiting: 0 });
    api.listAnnouncements.mockResolvedValue({ announcements: [] });
    api.listAudit.mockResolvedValue({ entries: [], nextBefore: null });
    for (const s of systemSections) await s.load(ctx as never, true);
    expect(api.listAudit).toHaveBeenCalledWith({ limit: 50, before: 'c2', action: 'elevate' });
    expect(api.getSettings).toHaveBeenCalled();
  });
});
