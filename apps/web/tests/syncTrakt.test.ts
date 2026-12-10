// Cartes Trakt et Simkl des réglages (LAST-1684) : non configuré (propriétaire seulement), connexion par code avec QR, compte lié
// avec ses options, et synchro silencieuse à l'ouverture (au plus une fois par quart d'heure).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getSyncState: vi.fn(),
  startDevice: vi.fn(),
  pollDevice: vi.fn(),
  runSync: vi.fn(),
  setSyncOptions: vi.fn(),
  unlinkSync: vi.fn(),
}));
const authState = vi.hoisted(() => ({ admin: false }));

vi.mock('../src/data/syncApi', () => api);
vi.mock('../src/data/auth', () => ({
  auth: { profile: { id: 'p1' } },
  canAdmin: () => authState.admin,
  isServerMode: () => true,
  onAuthChange: () => () => undefined,
  refreshRemote: vi.fn(() => Promise.resolve()),
}));
// Badge « Synchro Trakt / Simkl » du tableau des fonctions : compté à part (tests/featuresFlow.test.ts).
const unlocked = vi.hoisted(() => [] as string[]);
vi.mock('../src/data/features', () => ({ unlockFeature: (id: string) => { unlocked.push(id); return true; } }));
vi.mock('../src/ui/dom.js', () => ({ detailEl: document.body, toast: vi.fn() }));
vi.mock('../src/ui/admin-dialog', () => ({ confirmDialog: vi.fn(() => Promise.resolve(true)) }));
vi.mock('../src/ui/qrcode', () => ({ qrSvg: () => document.createElement('svg') }));

const { mountSyncCard } = await import('../src/ui/syncTrakt');

const LINK = {
  service: 'trakt', connected: true, username: 'cinephile', lastSyncAt: null, lastError: null, connectedAt: '2026-12-01T00:00:00.000Z',
  options: { history: true, watchlist: true, scrobble: false, playback: true },
};
const state = (trakt: object, simkl: object = { available: false, configured: false }) => ({
  services: { trakt: { available: true, configured: true, link: null, ...trakt }, simkl: { link: null, ...simkl } },
});

beforeEach(() => {
  document.body.innerHTML = '<div data-sync-slot></div>';
  authState.admin = false;
  vi.clearAllMocks();
});

describe('carte Trakt', () => {
  it('reste vide pour un profil quand le serveur n’a pas Trakt, et guide le propriétaire', async () => {
    api.getSyncState.mockResolvedValue(state({ available: false, configured: false }));
    await mountSyncCard();
    expect(document.querySelector('[data-sync-slot]')!.innerHTML).toBe('');
    authState.admin = true;
    await mountSyncCard();
    expect(document.body.textContent).toContain('Administration › Plateforme › Clés des services');
  });

  it('affiche le code à saisir et le QR code, puis le compte lié', async () => {
    vi.useFakeTimers();
    api.getSyncState.mockResolvedValue(state({}));
    api.startDevice.mockResolvedValue({ userCode: 'ABCD1234', verificationUrl: 'https://trakt.tv/activate', expiresAt: '', interval: 5, pending: 'x'.repeat(20) });
    api.pollDevice.mockResolvedValue({ status: 'connected', link: LINK });
    api.runSync.mockResolvedValue({ unchanged: false, counts: { watchedIn: 3, watchedOut: 1, listIn: 0, listOut: 0, listRemovedIn: 0, listRemovedOut: 0, resumeIn: 0 }, link: { ...LINK, lastSyncAt: new Date().toISOString() } });
    await mountSyncCard();
    document.querySelector<HTMLButtonElement>('[data-sync-connect]')!.click();
    await vi.waitFor(() => expect(document.querySelector('.sync-code')?.textContent).toBe('ABCD1234'));
    expect(document.querySelector('[data-sync-qr] svg')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(5000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(document.body.textContent).toContain('Synchro faite : 3 vus reçus, 1 vus envoyés.'));
    expect(api.runSync).toHaveBeenCalledWith('p1', 'trakt', true);
    expect(unlocked).toContain('trakt');
    expect(document.body.textContent).toContain('cinephile');
    const scrobble = document.querySelector<HTMLElement>('[data-sync-opt="scrobble"]')!;
    expect(scrobble.getAttribute('aria-checked')).toBe('false');
    api.setSyncOptions.mockResolvedValue({ link: { ...LINK, options: { ...LINK.options, scrobble: true } } });
    scrobble.click();
    expect(api.setSyncOptions).toHaveBeenCalledWith('p1', 'trakt', { scrobble: true });
  });

  it('propose de reconnecter après un refus de Trakt', async () => {
    api.getSyncState.mockResolvedValue(state({ link: { ...LINK, lastError: 'reconnect' } }));
    await mountSyncCard();
    expect(document.body.textContent).toContain('reconnecte le compte');
    expect(document.querySelector('[data-sync-connect]')?.textContent).toBe('Reconnecter');
  });
});

describe('carte Simkl', () => {
  it('s’affiche à côté de Trakt, cite Simkl et met le code prérempli dans le QR code', async () => {
    vi.useFakeTimers();
    api.getSyncState.mockResolvedValue(state({}, { available: true, configured: true }));
    api.startDevice.mockResolvedValue({
      userCode: 'BDWP-HQPK', verificationUrl: 'https://simkl.com/pin', verificationUrlComplete: 'https://simkl.com/pin?user_code=BDWP-HQPK',
      expiresAt: '', interval: 5, pending: 'x'.repeat(20),
    });
    api.pollDevice.mockResolvedValue({ status: 'pending' });
    await mountSyncCard();
    const simkl = document.querySelector('[data-sync-service="simkl"]')!;
    expect(document.querySelector('[data-sync-service="trakt"]')).not.toBeNull();
    expect(simkl.querySelector('.sync-credit a')?.getAttribute('href')).toBe('https://simkl.com');
    simkl.querySelector<HTMLButtonElement>('[data-sync-connect]')!.click();
    await vi.waitFor(() => expect(document.querySelector('[data-sync-service="simkl"] .sync-code')?.textContent).toBe('BDWP-HQPK'));
    expect(api.startDevice).toHaveBeenCalledWith('p1', 'simkl');
    // Une connexion à la fois : le bouton Trakt est grisé pendant l'attente.
    expect(document.querySelector<HTMLButtonElement>('[data-sync-service="trakt"] [data-sync-connect]')!.disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(api.pollDevice).toHaveBeenCalledWith('p1', 'simkl', 'x'.repeat(20));
    vi.useRealTimers();
  });
});

describe('synchro à l’ouverture', () => {
  it('lance la synchro d’un profil lié, puis pas avant un quart d’heure', async () => {
    const { syncNow } = await import('../src/data/syncAuto');
    api.getSyncState.mockResolvedValue(state({ link: LINK }));
    api.runSync.mockResolvedValue({ unchanged: true, counts: {}, link: LINK });
    await syncNow();
    await syncNow();
    expect(api.runSync).toHaveBeenCalledTimes(1);
  });

  it('synchronise chaque service lié, même si l’un est en panne', async () => {
    const { syncNow } = await import('../src/data/syncAuto');
    api.getSyncState.mockResolvedValue(state({ link: LINK }, { available: true, configured: true, link: { ...LINK, service: 'simkl' } }));
    api.runSync.mockImplementation((_p: string, service: string) => (service === 'trakt' ? Promise.reject(new Error('panne')) : Promise.resolve({ unchanged: true, counts: {}, link: LINK })));
    await syncNow(true);
    expect(api.runSync.mock.calls.map((c) => c[1])).toEqual(['trakt', 'simkl']);
  });
});

describe('carte Trakt : échecs et déconnexion', () => {
  it('un code refusé arrête l’attente et le dit', async () => {
    vi.useFakeTimers();
    api.getSyncState.mockResolvedValue(state({}, { available: true, configured: true }));
    api.startDevice.mockResolvedValue({ userCode: 'ABCD1234', verificationUrl: 'https://trakt.tv/activate', expiresAt: '', interval: 5, pending: 'x'.repeat(20) });
    api.pollDevice.mockRejectedValue(Object.assign(new Error('refusé'), { status: 400 }));
    await mountSyncCard();
    // La connexion Simkl laissée en attente par le test précédent est annulée d'abord (un service à la fois).
    document.querySelector<HTMLButtonElement>('[data-sync-cancel]')?.click();
    document.querySelector<HTMLButtonElement>('[data-sync-service="trakt"] [data-sync-connect]')!.click();
    await vi.waitFor(() => expect(document.querySelector('.sync-code')).not.toBeNull());
    await vi.advanceTimersByTimeAsync(5000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(document.body.textContent).toContain('Le code a expiré. Recommence.'));
    expect(document.querySelector('.sync-code')).toBeNull();
  });

  it('une synchro déjà en cours est signalée, et « Déconnecter » délie le compte', async () => {
    api.getSyncState.mockResolvedValue(state({ link: LINK }));
    api.runSync.mockRejectedValue(Object.assign(new Error('occupé'), { code: 'sync_busy' }));
    await mountSyncCard();
    document.querySelector<HTMLButtonElement>('[data-sync-run]')!.click();
    await vi.waitFor(() => expect(document.body.textContent).toContain('Une synchro est déjà en cours.'));
    api.unlinkSync.mockResolvedValue(undefined);
    document.querySelector<HTMLButtonElement>('[data-sync-unlink]')!.click();
    await vi.waitFor(() => expect(document.querySelector('[data-sync-connect]')?.textContent).toBe('Connecter Trakt'));
    expect(api.unlinkSync).toHaveBeenCalledWith('p1', 'trakt');
  });
});
