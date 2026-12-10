// Administration › Recommandations : libellés des traits, taux de l'entonnoir, tableau de bord, goût d'un profil.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { RecoOverview, RecoProfileDetail } from '../src/data/adminApi';

const overview: RecoOverview = {
  byDay: [{ day: new Date().toISOString().slice(0, 10), kind: 'impression', n: 40 }, { day: new Date().toISOString().slice(0, 10), kind: 'play', n: 4 }],
  kinds7d: { impression: 40, open: 8, search: 2, play: 4, finish: 2, hide: 1 },
  arms: [{ explore: false, impressions: 34, opens: 6, plays: 3 }, { explore: true, impressions: 6, opens: 2, plays: 1 }],
  bySurface: { home: 30, search: 10 },
  byDevice: { tv: 25, desktop: 15 },
  profiles: { withTaste: 2, active7d: 2, avgSignals: 12 },
  stops: { total: 4, abandons: 1 },
  topLiked: [{ key: 'g:878', weight: 1.2 }, { key: 'x:evening|tv', weight: 0.4 }],
  topDisliked: [{ key: 'g:35', weight: -0.8 }],
  total: 57,
};
const detail: RecoProfileDetail = {
  signals: 12, updatedAt: Date.now(), liked: [{ key: 'l:ja', weight: 1 }], disliked: [],
  events: [{ at: Date.now(), profileId: 'p1', profile: 'Alice', kind: 'stop', item: 'tv:1399', surface: 'player', device: 'tv', value: 0.123, explore: true }],
};
const paths: string[] = [];
vi.mock('../src/data/userApi', async (orig) => ({
  ...(await orig<typeof import('../src/data/userApi')>()),
  call: (path: string) => {
    paths.push(path);
    if (path === '/reco') return Promise.resolve(overview);
    if (path.startsWith('/reco/events')) return Promise.resolve({ events: detail.events });
    if (path.startsWith('/reco/profiles/')) return Promise.resolve(detail);
    return Promise.resolve({ profiles: [{ profileId: 'p1', name: 'Alice', account: 'alice', isKid: true, signals: 12, updatedAt: Date.now(), events7d: 9 }] });
  },
}));

const shell = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
document.body.innerHTML = shell.slice(shell.indexOf('<body>') + 6, shell.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');

const model = await import('../src/data/recoAdmin');
const view = await import('../src/ui/admin/reco');
const { SECTIONS } = await import('../src/ui/admin/sections');
const genres = { 878: 'Science-fiction' };

describe('libellés et taux', () => {
  it('traits de goût lisibles', () => {
    expect(['g:878', 'g:1', 'd:1990', 't:tv', 't:x', 'p:5', 'k:9', 'x:evening|tv', 'x:mobile|movie', 'x:zz|tv', 'z:1'].map((k) => model.featureLabel(k, genres)))
      .toEqual(['Science-fiction', 'Genre 1', 'Années 1990', 'Séries', 'x', 'Personne n° 5', 'Mot-clé n° 9', 'Séries le soir', 'Films sur mobile', 'Séries zz', 'z:1']);
    expect(model.featureLabel('l:en', genres)).toMatch(/^Langue : /);
    expect(model.featureLabel('c:FR', genres)).toMatch(/^Pays : /);
  });

  it('entonnoir, exploration et séries par jour', () => {
    expect(model.recoRates(overview)).toEqual({
      openRate: 10 / 40, playRate: 4 / 40, finishRate: 0.5, abandonRate: 0.25, hideRate: 1 / 40, explorePlay: 1 / 6, exploitPlay: 3 / 34,
    });
    const none = model.recoRates({ ...overview, kinds7d: {}, arms: [], stops: { total: 0, abandons: 0 } });
    expect(Object.values(none).every((v) => v === null)).toBe(true);
    expect(model.lastDays('2026-12-10', 3)).toEqual(['2026-12-08', '2026-12-09', '2026-12-10']);
    expect(model.dailySeries([{ day: '2026-12-09', kind: 'open', n: 2 }, { day: '2026-12-09', kind: 'search', n: 1 }], ['2026-12-08', '2026-12-09'], ['open', 'search'])).toEqual([0, 3]);
    expect(model.sortedCounts({ b: 1, a: 1, c: 5 })).toEqual([['c', 5], ['a', 1], ['b', 1]]);
  });
});

describe('section de la console', () => {
  it('tableau de bord, goût d’un profil, actualisation', async () => {
    const section = SECTIONS.find((s) => s.id === 'reco')!;
    expect(section.group).toBe('pilotage');
    const root = document.createElement('div');
    const ctx = { S: {} as Record<string, any>, isCurrent: () => true, paint: () => { root.innerHTML = view.recoHTML(ctx.S); view.bindReco(root, ctx); } };
    await view.loadReco(ctx, false);
    expect(root.textContent).toContain('Recommandations');
    expect(root.textContent).toContain('Science-fiction');
    expect(root.textContent).toContain('Séries le soir');
    expect(root.querySelectorAll('.adm-reco-chip.is-warn')).toHaveLength(1);
    expect(root.querySelector('a[href="#/tv/1399"]')).not.toBeNull();

    (root.querySelector('[data-adm-reco-profile="p1"]') as HTMLElement).click();
    await vi.waitFor(() => expect(root.textContent).toContain('Goût de Alice'));
    expect(paths).toContain('/reco/profiles/p1');
    expect(root.textContent).toContain('0.12');
    (root.querySelector('[data-adm-reco-profile="p1"]') as HTMLElement).click();
    expect(root.textContent).not.toContain('Goût de Alice');

    (root.querySelector('[data-adm-reco-reload]') as HTMLElement).click();
    await vi.waitFor(() => expect(paths.filter((p) => p === '/reco')).toHaveLength(2));
  });

  it('états vides', () => {
    expect(view.featureChips([], 'ok')).toContain('Rien pour le moment');
    const data = { overview: { ...overview, kinds7d: {}, bySurface: {}, byDevice: {} }, profiles: [], events: [] };
    const html = view.recoHTML({ reco: { status: 'ready', value: data } });
    expect(html).toContain('Aucun profil n’a encore de goût');
    expect(html).toContain('Aucun signal pour le moment.');
    expect(html).toContain('Aucun signal sur 7 jours.');
  });
});
