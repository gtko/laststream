// Carte « Importer depuis une autre app » : repli/dépli, Plex (autorisation, serveur, historique), erreur Stremio,
// import interrompu, copie du rapport, étape des addons et addons déjà importés.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MigrationBundle } from '../src/data/migration/types';

const runJobMock = vi.fn();
const plexHistory = vi.fn();
const stremioRead = vi.fn();
vi.mock('../src/data/migration/runner', async (orig) => ({ ...(await orig<Record<string, unknown>>()), runJob: (...a: unknown[]) => runJobMock(...a) }));
vi.mock('../src/data/migration/plex', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  createPlexPin: async () => ({ id: 7, code: 'abcd', authUrl: 'https://plex.test/auth' }),
  checkPlexPin: async () => 'jeton-plex',
  listPlexServers: async () => [{ name: 'Salon', token: 't', uris: [], owned: true }, { name: 'Ami', token: 't2', uris: [], owned: false }],
  readPlexHistory: (...a: unknown[]) => plexHistory(...a),
}));
vi.mock('../src/data/migration/stremio', async (orig) => ({ ...(await orig<Record<string, unknown>>()), readStremioAccount: (...a: unknown[]) => stremioRead(...a) }));

let detail: HTMLElement;
let renderCard: () => string;
const q = <T extends Element = HTMLElement>(s: string) => detail.querySelector(s) as T;
const settle = async (n = 5) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setTimeout(r, 0)); };
const click = (sel: string) => q<HTMLElement>(sel).click();

const plexBundle = (): MigrationBundle => ({
  source: 'plex',
  items: [{ uid: 'p1', action: 'watched', type: 'movie', ref: { tmdb: 603 } as never, title: 'Matrix' }],
  addons: [{ manifestUrl: 'https://a.test/manifest.json', name: 'Addon A' }, { manifestUrl: 'https://cinemeta.test/manifest.json', name: 'Cinemeta', official: true }],
  notes: [],
});

beforeAll(async () => {
  document.body.innerHTML = '<div id="app"></div><div id="detail"></div><div id="modal"><div class="modal"></div></div><div id="modal-body"></div><button id="modal-close"></button><div id="toast"></div>';
  detail = document.getElementById('detail') as HTMLElement;
  renderCard = (await import('../src/ui/migration')).migrationCard;
});

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('laststream.migrationOpen', '1');
  runJobMock.mockReset();
  runJobMock.mockImplementation(async (job: { status: string; finishedAt?: number }) => { job.status = 'done'; job.finishedAt = Date.now(); });
  plexHistory.mockReset();
  stremioRead.mockReset();
  detail.innerHTML = renderCard();
  const back = detail.querySelector<HTMLElement>('[data-mg-back], [data-mg-new]');
  if (back) back.click();
});

afterEach(() => { vi.useRealTimers(); });

describe('carte de migration : parcours', () => {
  it('se replie et se déplie ; le focus revient sur le titre', () => {
    q<HTMLElement>('[data-mg-src]').focus();
    click('[data-mg-toggle]');
    expect(q('#mg-card').dataset.expanded).toBe('false');
    expect(q('#mg-body').hasAttribute('inert')).toBe(true);
    expect(document.activeElement).toBe(q('[data-mg-toggle]'));
    expect(localStorage.getItem('laststream.migrationOpen')).toBe('0');
    click('[data-mg-toggle]');
    expect(q('#mg-card').dataset.expanded).toBe('true');
    expect(q('#mg-body').hasAttribute('inert')).toBe(false);
  });

  it('Plex : autorisation, choix du serveur, lecture de l’historique puis aperçu', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    plexHistory.mockImplementation(async (_s: unknown, _t: string, opts: { onProgress: (d: number, t: number) => void }) => { opts.onProgress(1, 2); return plexBundle(); });
    click('[data-mg-src="plex"]');
    click('[data-mg-plex-auth]');
    await vi.advanceTimersByTimeAsync(0);
    expect(open).toHaveBeenCalledWith('https://plex.test/auth', '_blank', 'noopener');
    expect(q('a[href="https://plex.test/auth"]')).not.toBeNull(); // « Rouvrir la page » pendant l’attente
    await vi.advanceTimersByTimeAsync(2100);
    const radios = [...detail.querySelectorAll<HTMLInputElement>('input[name=server]')];
    expect(radios).toHaveLength(2);
    expect(q('#mg-plex').textContent).toMatch(/Ami \(partagé\)/);
    q<HTMLFormElement>('#mg-plex').requestSubmit();
    await vi.advanceTimersByTimeAsync(0);
    expect(plexHistory.mock.calls[0]![1]).toBe('jeton-plex');
    expect(q('#mg-in').dataset.phase).toBe('preview');
    open.mockRestore();
  });

  it('Stremio : une erreur inattendue est expliquée sur le formulaire', async () => {
    stremioRead.mockRejectedValue(new Error('boom'));
    click('[data-mg-src="stremio"]');
    click('[data-mg-ack]');
    q<HTMLInputElement>('input[name=email]').value = 'a@b.c';
    q<HTMLInputElement>('input[name=password]').value = 'secret';
    q<HTMLFormElement>('#mg-stremio').requestSubmit();
    await settle();
    expect(q('#mg-in').dataset.phase).toBe('stremio');
    expect(q('#mg-alert').textContent).toBe('Lecture impossible : boom.');
  });

  it('addons : étape facultative, un addon coché active l’import ; import coupé puis rapport copié', async () => {
    plexHistory.mockResolvedValue(plexBundle());
    vi.spyOn(window, 'open').mockReturnValue(null);
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    click('[data-mg-src="plex"]');
    click('[data-mg-plex-auth]');
    await vi.advanceTimersByTimeAsync(2100);
    q<HTMLFormElement>('#mg-plex').requestSubmit();
    await vi.advanceTimersByTimeAsync(0);
    vi.useRealTimers();
    // Décocher « Vus » : seuls les addons restent à importer.
    q<HTMLInputElement>('[data-mg-cat="watched"]').click();
    expect(q<HTMLButtonElement>('[data-mg-run]').disabled).toBe(true);
    q<HTMLInputElement>('[data-mg-addons-on]').click();
    expect(q<HTMLInputElement>('[data-mg-addon="https://cinemeta.test/manifest.json"]').disabled).toBe(true);
    q<HTMLInputElement>('[data-mg-addon="https://a.test/manifest.json"]').click();
    expect(q<HTMLButtonElement>('[data-mg-run]').disabled).toBe(false);
    q<HTMLInputElement>('[data-mg-addon="https://a.test/manifest.json"]').click();
    expect(q<HTMLButtonElement>('[data-mg-run]').disabled).toBe(true);
    q<HTMLInputElement>('[data-mg-cat="watched"]').click();
    // Première tentative coupée : l’import passe en pause avec la raison.
    runJobMock.mockRejectedValueOnce(new Error('coupure'));
    click('[data-mg-run]');
    await settle();
    expect(q('.mg-step').textContent).toMatch(/Import interrompu \(coupure\)/);
    click('[data-mg-resume]');
    await settle(10);
    expect(q('#mg-in').dataset.phase).toBe('report');
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    click('[data-mg-copy]');
    await settle();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(String((writeText.mock.calls[0] as unknown[])[0])).toMatch(/Plex/);
  });

  it('addons déjà importés : « Retirer » les enlève de l’appareil', async () => {
    const { setAddonCatalog, readAddonCatalogs } = await import('../src/data/addonCatalog');
    setAddonCatalog('addon-x', { manifestUrl: 'https://x.test/manifest.json', name: 'X', home: false, catalogs: [], idPrefixes: [], types: [], resources: { meta: false, stream: true }, at: 1, imported: true } as never);
    detail.innerHTML = renderCard();
    expect(q('[data-mg-addon-remove="addon-x"]')).not.toBeNull();
    click('[data-mg-addon-remove="addon-x"]');
    expect(readAddonCatalogs()['addon-x']).toBeUndefined();
    expect(q('[data-mg-addon-remove="addon-x"]')).toBeNull();
  });
});
