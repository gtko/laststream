// Accueil hors connexion rendu dans le DOM : téléchargements terminés puis titres du NAS / serveur de la maison, clic = lecture
// directe, et message d'aide quand rien n'est lisible. Téléchargements, index des serveurs et lecteur simulés.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  items: [] as unknown[],
  titles: [] as unknown[],
  playBest: vi.fn(),
}));

vi.mock('../src/downloads/service', () => ({
  platformAvailability: () => ({ ok: true }),
  listDownloads: () => h.items,
  subscribeDownloads: vi.fn(() => () => undefined),
}));
vi.mock('../src/mediaServers/local', () => ({ offlineTitles: () => Promise.resolve(h.titles) }));
vi.mock('../src/player/sessionLoader', () => ({ playBest: h.playBest, closePlayer: vi.fn(), isPlayerOpen: () => false }));

beforeAll(() => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
});

beforeEach(() => {
  h.items = [];
  h.titles = [];
  h.playBest.mockClear();
});

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('accueil hors connexion (DOM)', () => {
  it('montre les téléchargements puis la médiathèque, et lance la lecture au clic', async () => {
    h.items = [{ id: 'tv:2:1:5', metaId: 'tv:2', title: 'Série', season: 1, episode: 5, state: 'done', updatedAt: 2, source: { copies: [] } }];
    h.titles = [{ type: 'movie', tmdb: 550, title: 'Fight Club', year: 1999, key: 'a' }];
    const m = await import('../src/ui/offlineHome');
    await m.renderOfflineHome('<header class="topbar"></header>', true);
    await flush();
    const app = document.getElementById('app')!;
    expect(app.querySelector('.off-banner')?.textContent).toContain('Pas de connexion internet');
    const cards = [...app.querySelectorAll<HTMLElement>('[data-offline-play]')];
    expect(cards.map((c) => c.dataset.tile)).toEqual(['tv:2', 'movie:550']);
    expect(app.querySelector('[data-open]')).toBeNull();
    const first = cards[0]!;
    first.click();
    expect(h.playBest).toHaveBeenCalledWith(expect.objectContaining({ key: 'tv:2', season: 1, episode: 5 }), first);
    m.stopOfflineHome();
  });

  it('rien de lisible : explique quoi faire ; catalogue muet (internet coupé derrière la box) : autre titre', async () => {
    const m = await import('../src/ui/offlineHome');
    await m.renderOfflineHome('', false);
    const app = document.getElementById('app')!;
    expect(app.querySelector('.off-banner strong')?.textContent).toBe('Le catalogue ne répond pas');
    expect(app.querySelector('a[href="#/downloads"]')).not.toBeNull();
    expect(app.querySelector('[data-retry]')).not.toBeNull();
    expect(app.querySelector('[data-settings]')?.textContent).toBe('Réglages');
    m.stopOfflineHome();
  });
});
