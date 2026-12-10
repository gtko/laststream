// Espace TV (#/tele, #/tele/soir) : pages affichées depuis le guide, rangées complémentaires (favoris, émissions, replay), erreurs et rafraîchissement.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const guideMock = vi.hoisted(() => ({ loadGuide: vi.fn(), loadShows: vi.fn(), fetchProviders: vi.fn(), favoriteAirings: vi.fn(), startLivePreview: vi.fn(), stopLivePreview: vi.fn() }));

vi.mock('../src/data/showsApi', async (orig) => ({ ...(await orig<typeof import('../src/data/showsApi')>()), loadGuide: guideMock.loadGuide, loadShows: guideMock.loadShows }));
vi.mock('../src/ui/providers', async (orig) => ({ ...(await orig<typeof import('../src/ui/providers')>()), fetchProviders: guideMock.fetchProviders }));
vi.mock('../src/ui/shows.js', async (orig) => ({ ...(await orig<typeof import('../src/ui/shows.js')>()), favoriteAirings: guideMock.favoriteAirings }));
vi.mock('../src/ui/tvLivePreview.js', () => ({ startLivePreview: guideMock.startLivePreview, stopLivePreview: guideMock.stopLivePreview }));

let tv: typeof import('../src/ui/tvHub');
let state: { kind: string; token: number };

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  (document.getElementById('player') as HTMLElement).hidden = true;
  tv = await import('../src/ui/tvHub');
  ({ state } = await import('../src/ui/state.js') as unknown as { state: { kind: string; token: number } });
});

afterEach(() => {
  tv.teardownTvHub();
  vi.useRealTimers();
});

const detail = () => document.getElementById('detail') as HTMLElement;
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };

function guideAt(now: number) {
  const channels = [
    { epgId: 'e1', playId: 'c1', name: 'Une', logo: 'https://img/1.png', num: 1 },
    { epgId: 'e2', playId: 'c2', name: 'Deux', logo: '', num: 2 },
  ];
  const programs = [
    { channelId: 'e1', start: now - 600, stop: now + 3600, title: 'Le grand film', icon: 'https://img/film.jpg', category: 'Film', desc: 'Un résumé.' },
    { channelId: 'e1', start: now + 3600, stop: now + 7200, title: 'La suite' },
    { channelId: 'e2', start: now - 60, stop: now + 600, title: 'Journal' },
  ];
  return { channels, programs, channelOf: (p: { channelId: string }) => channels.find((c) => c.epgId === p.channelId), catalog: new Map([['c1', { id: 'c1' }]]), at: now };
}

const show = { id: 42, name: 'Quotidien', backdrop: '/b.jpg', poster: '/p.jpg', aliases: [], airings: [], platform: '', next: null };

describe('accueil TV', () => {
  it('affiche la une, le zapping, le direct, puis les favoris, les émissions et le replay gratuit', async () => {
    const now = Math.floor(Date.now() / 1000);
    guideMock.loadGuide.mockResolvedValue(guideAt(now));
    guideMock.loadShows.mockResolvedValue({ shows: [show] });
    guideMock.fetchProviders.mockResolvedValue({ link: '', flatrate: [], free: [{ name: 'TF1+', logo: 'https://img/tf1.png' }], rent: [], buy: [] });
    guideMock.favoriteAirings.mockResolvedValue([]);
    await tv.showTvHome();
    await flush();
    const page = detail();
    expect(page.querySelector('#tvh-title')?.textContent).toBe('Le grand film');
    expect(page.querySelectorAll('.tvh-chip')).toHaveLength(2);
    expect(page.querySelectorAll('.tvh-now')).toHaveLength(2);
    expect(page.querySelector('#tvh-shows-h')).not.toBeNull();
    expect(page.querySelector('.tvh-replay')?.getAttribute('aria-label')).toContain('Replay sur TF1+');
    expect(guideMock.startLivePreview).toHaveBeenCalled();
  });

  it('message d’erreur quand le guide ne répond pas', async () => {
    guideMock.loadGuide.mockRejectedValue(new Error('down'));
    await tv.showTvHome();
    expect(detail().textContent).toContain('La TV n’a pas pu être chargée.');
  });

  it('programme presque fini : la minute suivante recharge la page quand un programme est fini', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const now = Math.floor(Date.now() / 1000);
    const g = guideAt(now);
    g.programs = [{ channelId: 'e2', start: now - 60, stop: now + 30, title: 'Bientôt fini' }];
    guideMock.loadGuide.mockResolvedValue(g);
    guideMock.loadShows.mockResolvedValue(null);
    guideMock.favoriteAirings.mockRejectedValue(new Error('x'));
    await tv.showTvHome();
    expect(detail().querySelector('.tvh-hero-title')?.textContent).toBe('Bientôt fini');
    expect(detail().querySelector('.tvh-bar, .progress')).not.toBeNull();
    const calls = guideMock.loadGuide.mock.calls.length;
    vi.advanceTimersByTime(60_000);
    expect(guideMock.loadGuide.mock.calls.length).toBe(calls + 1);
  });

  it('une liste de favoris modifiée recharge l’accueil TV affiché', async () => {
    const now = Math.floor(Date.now() / 1000);
    guideMock.loadGuide.mockResolvedValue(guideAt(now));
    guideMock.loadShows.mockResolvedValue({ shows: [] });
    guideMock.favoriteAirings.mockResolvedValue([]);
    tv.showRoute('');
    await flush();
    const calls = guideMock.loadGuide.mock.calls.length;
    window.dispatchEvent(new Event('ls:tv-favs'));
    expect(guideMock.loadGuide.mock.calls.length).toBe(calls + 1);
    expect(state.kind).toBe('tele');
  });
});

describe('soirée TV', () => {
  it('affiche la soirée ou un message quand le guide ne la donne pas', async () => {
    const now = Math.floor(Date.now() / 1000);
    guideMock.loadGuide.mockResolvedValue(guideAt(now));
    guideMock.loadShows.mockResolvedValue({ shows: [show] });
    tv.showRoute('soir');
    await flush();
    expect(detail().querySelector('#tvh-title')).not.toBeNull();
    expect(detail().textContent).toMatch(/soir/i);
  });

  it('message d’erreur quand le guide ne répond pas', async () => {
    guideMock.loadGuide.mockRejectedValue(new Error('down'));
    await tv.showTonight();
    expect(detail().textContent).toContain('Le programme du soir n’a pas pu être chargé.');
  });
});
