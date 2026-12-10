// Lot 26 : clés des services de la console (enregistrer, effacer, importer, tester depuis la ligne) et « Précédemment »
// (encart de la fiche, fenêtre, lancement de l'épisode, porte avant la lecture).
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getServiceKeys: vi.fn(async () => ({ services: {} })),
  putServiceKeys: vi.fn(async (_patch: Record<string, string | null>) => ({ services: { tvdbApiKey: { set: true, last4: '…1234', source: 'db' } } })),
  importServiceKeys: vi.fn(async () => ({ services: {}, imported: ['tmdbToken', 'tvdbApiKey'] })),
  testProvider: vi.fn(async (id: string) => ({ id, ok: true, status: 200, latencyMs: 80 })),
}));
vi.mock('../src/data/adminApi', async (orig) => ({ ...(await orig<typeof import('../src/data/adminApi')>()), ...api }));
vi.mock('../src/ui/admin-dialog', () => ({ confirmDialog: vi.fn(async () => true) }));
vi.mock('hls.js', () => ({ default: class { static isSupported = () => false; } }));
const tmdb = vi.hoisted(() => vi.fn(async (p: string) => (p.includes('/season/') ? { overview: 'Season overview', episodes: [] } : { name: 'Ma série', backdrop_path: '/b.jpg' })));
vi.mock('../src/data/lt', async (orig) => ({ ...(await orig<typeof import('../src/data/lt')>()), tmdb }));
vi.mock('../src/ui/seasons', async (orig) => ({
  ...(await orig<typeof import('../src/ui/seasons')>()),
  seasonEpisodes: async () => ({
    canonical: false, overview: '',
    episodes: [{ episode_number: 1, name: 'Le début', overview: 'Tout commence.' }, { episode_number: 2, name: 'La suite', overview: '' }, { episode_number: 3, name: 'La fin', overview: 'x' }],
  }),
}));
vi.mock('../src/data/prevDue', async (orig) => ({ ...(await orig<typeof import('../src/data/prevDue')>()), prevDue: () => true }));

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeAll(() => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(html)![1]!.replace(/<script[\s\S]*?<\/script>/g, '') + '<div id="adm-host"></div>';
});

describe('clés des services : actions de la section', () => {
  it('enregistre une clé saisie, efface, importe, teste et recharge', async () => {
    const { servicesSections } = await import('../src/ui/admin/services');
    const sec = servicesSections[0]!;
    const host = document.getElementById('adm-host')!;
    const S: Record<string, unknown> = { serviceKeys: { status: 'ready', error: '', value: { services: { tmdbToken: { set: true, last4: '…abcd', source: 'db' } } } } };
    const ctx = { S, isCurrent: () => true, paint: () => { host.innerHTML = sec.render(S); sec.bind(host, ctx); } };
    ctx.paint();
    host.querySelector<HTMLFormElement>('#adm-svc')!.requestSubmit();
    await flush();
    expect(host.querySelector('#adm-svc-msg')!.textContent).toBe('Rien à enregistrer.');
    (host.querySelector('[name="svc.tvdbApiKey"]') as HTMLInputElement).value = 'cle-tvdb';
    host.querySelector<HTMLFormElement>('#adm-svc')!.requestSubmit();
    await vi.waitFor(() => expect(api.putServiceKeys).toHaveBeenCalledWith({ tvdbApiKey: 'cle-tvdb' }));
    await vi.waitFor(() => expect(host.querySelector('[data-adm-svc-clear="tvdbApiKey"]')).not.toBeNull());
    host.querySelector<HTMLButtonElement>('[data-adm-svc-clear="tvdbApiKey"]')!.click();
    await vi.waitFor(() => expect(api.putServiceKeys).toHaveBeenCalledWith({ tvdbApiKey: null }));
    host.querySelector<HTMLButtonElement>('[data-adm-svc-import]')!.click();
    await vi.waitFor(() => expect(api.importServiceKeys).toHaveBeenCalled());
    S.serviceKeys = { status: 'ready', error: '', value: { services: { tmdbToken: { set: true, source: 'env' } } } };
    ctx.paint();
    host.querySelector<HTMLButtonElement>('[data-adm-svc-test="tmdb"]')!.click();
    await vi.waitFor(() => expect(host.textContent).toContain('Clé valide · 80 ms'));
    await sec.load(ctx, false);
    expect(api.getServiceKeys).toHaveBeenCalled();
  });
});

describe('« Précédemment »', () => {
  it('encart de la fiche : la fenêtre résume, « Lancer » clique sur Lecture', async () => {
    const { renderFichePrev } = await import('../src/ui/previously');
    const detail = document.getElementById('detail')!;
    detail.innerHTML = '<div id="f-prev" hidden></div><button type="button" data-play>Lecture</button>';
    const play = vi.fn();
    detail.querySelector('[data-play]')!.addEventListener('click', play);
    renderFichePrev({ key: 'tv:42', id: 42, name: 'Ma série', backdropPath: '/b.jpg' }, { s: 1, e: 3 });
    const slot = detail.querySelector<HTMLElement>('#f-prev')!;
    expect(slot.hidden).toBe(false);
    slot.querySelector<HTMLButtonElement>('[data-pv-open]')!.click();
    const body = () => document.querySelector('.pv .pv-body');
    await vi.waitFor(() => expect(body()!.textContent).toContain('Le début'));
    document.querySelector<HTMLButtonElement>('[data-pv-go]')!.click();
    await vi.waitFor(() => expect(play).toHaveBeenCalled());
    slot.querySelector<HTMLButtonElement>('[data-pv-pass]')?.click();
  });

  it('porte avant la lecture : « Passer le résumé » lance aussi l’épisode', async () => {
    const { previouslyGate } = await import('../src/ui/previously');
    const done = previouslyGate({ key: 'tv:42', id: 42, name: 'Ma série', season: 1, episode: 2 }, null);
    await vi.waitFor(() => expect(document.querySelector('.pv.is-gate')).not.toBeNull());
    expect(document.querySelector('.pv-title')!.textContent).toBe('Ma série');
    document.querySelector<HTMLButtonElement>('[data-pv-skip]')!.click();
    await expect(done).resolves.toBe(true);
  });
});
