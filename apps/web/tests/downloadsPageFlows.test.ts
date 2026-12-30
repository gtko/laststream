// Écran #/downloads : fanart du titre en tête lu chez TMDB, débit des autres téléchargements en cours, « Tout supprimer »
// confirmé, choix « Où enregistrer » sur le web. Service et TMDB mockés.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const mgr = { pause: vi.fn(), resume: vi.fn(), retry: vi.fn(), remove: vi.fn(() => Promise.resolve()), pauseAll: vi.fn(), resumeAll: vi.fn(), list: vi.fn(() => [] as unknown[]), reorder: vi.fn() };
  return { mgr, items: [] as unknown[], tmdb: vi.fn(async (_p: string): Promise<unknown> => ({})) };
});

vi.mock('../src/downloads/service', () => ({
  downloadDestination: () => 'app',
  platformAvailability: () => ({ ok: true }),
  getDownloads: vi.fn(() => Promise.resolve(h.mgr)),
  downloadIdFor: (t: { key: string }) => t.key,
  subscribeDownloads: vi.fn((fn: (items: unknown[]) => void) => { fn(h.items); return () => undefined; }),
  listDownloads: () => h.items,
  getSpace: vi.fn(() => Promise.resolve({ used: 1, limit: 10, ratio: 0.1, warn: false, full: false })),
  persistStorage: vi.fn(() => Promise.resolve(true)),
  purgeAll: vi.fn(() => Promise.resolve()),
}));
vi.mock('../src/data/lt', async (orig) => ({ ...(await orig<Record<string, unknown>>()), tmdb: (p: string) => h.tmdb(p) }));

const item = (id: string, state: string) => ({ id, metaId: id, title: 'Titre ' + id, state, bytesDone: 500, bytesTotal: 1000, source: { copies: [] } });
const detail = () => document.getElementById('detail')!;
const settle = async (n = 5) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setTimeout(r, 0)); };
const open = async () => {
  const { showDownloads } = await import('../src/ui/downloads');
  await showDownloads();
  await settle();
};

beforeAll(() => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  document.getElementById('detail')!.hidden = false;
});

beforeEach(() => {
  h.items = [];
  h.tmdb.mockReset().mockResolvedValue({});
  Object.values(h.mgr).forEach((f) => f.mockClear());
  localStorage.clear();
});

afterEach(async () => {
  (await import('../src/ui/downloads')).teardownDownloads();
  document.querySelectorAll('.dl-layer').forEach((l) => l.remove());
});

describe('écran #/downloads : parcours', () => {
  it('le fanart du titre en tête arrive de TMDB sans redessiner la page', async () => {
    h.tmdb.mockResolvedValue({ backdrop_path: '/fond.jpg' });
    h.items = [item('movie:42', 'running')];
    await open();
    expect(h.tmdb).toHaveBeenCalledWith('movie/42');
    const bg = detail().querySelector('[data-dl-hero] .dl-hero-bg')!;
    expect(bg.classList.contains('no-img')).toBe(false);
    expect(bg.querySelector('img')!.getAttribute('src')).toContain('/fond.jpg');
  });

  it('un épisode terminé affiche son image et son numéro ; une seule demande par titre', async () => {
    h.tmdb.mockResolvedValue({ backdrop_path: '/serie.jpg' });
    h.items = [1, 2].map((episode) => ({ ...item('tv:77:1:' + episode, 'done'), metaId: 'tv:77', season: 1, episode }));
    await open();
    expect(h.tmdb).toHaveBeenCalledTimes(1);
    expect(h.tmdb).toHaveBeenCalledWith('tv/77');
    const rows = Array.from(detail().querySelectorAll('.dl-row.is-done'));
    expect(rows.map((row) => row.querySelector('.dl-ttl span')!.textContent)).toEqual(['S1 É1', 'S1 É2']);
    expect(rows.every((row) => row.querySelector('.dl-thumb img')!.getAttribute('src')!.includes('/serie.jpg'))).toBe(true);
  });

  it('deux téléchargements en cours : le second, dans la file, a sa place pour le débit', async () => {
    h.items = [item('movie:1', 'running'), item('movie:2', 'running')];
    await open();
    expect(detail().querySelector('[data-dl-hero]')!.getAttribute('data-dl-row')).toBe('movie:1');
    expect(detail().querySelector('.dl-row[data-dl-row="movie:2"] [data-dl-speed]')!.textContent).toBe('');
  });

  it('« Tout supprimer » demande confirmation puis efface chaque téléchargement', async () => {
    h.items = [item('movie:1', 'done'), item('movie:2', 'done')];
    await open();
    (detail().querySelector('[data-dl-act="remove-all"]') as HTMLElement).click();
    expect(document.querySelector('.dl-sheet')!.textContent).toContain('2 titres seront effacés');
    expect(h.mgr.remove).not.toHaveBeenCalled();
    (document.querySelector('[data-dl-yes]') as HTMLElement).click();
    await settle();
    expect(h.mgr.remove.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['movie:1', 'movie:2']);
  });

  it('web : « Dans l’app, hors connexion » est retenu et garde le focus', async () => {
    h.items = [item('movie:1', 'done')];
    await open();
    const appOpt = detail().querySelector('[data-dl-act="dest-app"]') as HTMLElement;
    expect(appOpt.getAttribute('aria-checked')).toBe('false');
    appOpt.click();
    const after = detail().querySelector('[data-dl-act="dest-app"]') as HTMLElement;
    expect(after.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(after);
    const { getWebDestination } = await import('../src/downloads/settings');
    expect(getWebDestination()).toBe('app');
  });
});
