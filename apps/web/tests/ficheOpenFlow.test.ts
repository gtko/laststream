// Ouverture d'une fiche (ui/fiche) : fiche introuvable (message et Réessayer), titre jouable avec bande-annonce
// enchaînée sur la lecture (cible de lecture du film), barre d'action fixe qui apparaît une fois les boutons passés.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('hls.js', () => ({ default: class { static isSupported = () => false; } }));
const spy = vi.hoisted(() => ({ fail: true, trailerOpts: [] as { request: Record<string, unknown> }[] }));
vi.mock('../src/ui/ficheModel', async (orig) => {
  const m = await orig<typeof import('../src/ui/ficheModel')>();
  const RAW = {
    title: 'Dune', original_title: 'Dune', release_date: '2021-09-15', runtime: 155, status: 'Released', original_language: 'en',
    overview: 'Sur Arrakis.', genres: [{ id: 878, name: 'Science-Fiction' }],
    videos: { results: [{ key: 'abcdefghijk', site: 'YouTube', type: 'Trailer', name: 'Bande-annonce', iso_639_1: 'fr' }] },
    credits: { cast: [{ id: 1, name: 'Timothée Chalamet', character: 'Paul', profile_path: '/p.jpg' }], crew: [] },
  };
  return {
    ...m,
    fetchFull: async (type: string, id: string | number) => {
      if (spy.fail) throw new Error('réseau');
      return m.buildModel(type, id, RAW, null, null);
    },
  };
});
vi.mock('../src/ui/trailerPlay', async (orig) => ({
  ...(await orig<typeof import('../src/ui/trailerPlay')>()),
  autoPlayOn: () => true,
  createTrailerPlay: (o: { request: Record<string, unknown> }) => { spy.trailerOpts.push(o); return null; },
}));
vi.mock('../src/mediaServers/owned', async (orig) => ({ ...(await orig<typeof import('../src/mediaServers/owned')>()), canPlayTitle: () => true }));

let fiche: typeof import('../src/ui/fiche');
let ioCb: ((e: { isIntersecting: boolean; boundingClientRect: { top: number } }[]) => void) | null = null;
const detail = () => document.getElementById('detail') as HTMLElement;

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  window.scrollTo = () => undefined;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: typeof ioCb) { if (!ioCb) ioCb = cb; }
    observe() { /* rien */ }
    unobserve() { /* rien */ }
    disconnect() { /* rien */ }
  });
  fiche = await import('../src/ui/fiche');
});

describe('ouverture d’une fiche', () => {
  it('fiche introuvable : message d’erreur et bouton Réessayer', async () => {
    spy.fail = true;
    await fiche.showFiche('movie', 438631);
    expect(detail().querySelector('.f-error')).not.toBeNull();
    expect(detail().querySelector('[data-fretry="movie:438631"]')).not.toBeNull();
  });

  it('titre jouable : bande-annonce enchaînée sur la lecture du film, barre fixe après les boutons', async () => {
    spy.fail = false;
    ioCb = null;
    await fiche.showFiche('movie', 438631);
    expect(detail().querySelector('#f-title')).not.toBeNull();
    expect(spy.trailerOpts.at(-1)!.request).toMatchObject({ type: 'movie', id: '438631', key: 'movie:438631', season: null, episode: null });
    const bar = detail().querySelector('#f-sticky') as HTMLElement;
    ioCb!([{ isIntersecting: false, boundingClientRect: { top: -50 } }]);
    expect(bar.classList.contains('is-on')).toBe(true);
    expect((bar.querySelector('button') as HTMLButtonElement).tabIndex).toBe(0);
    ioCb!([{ isIntersecting: true, boundingClientRect: { top: 10 } }]);
    expect(bar.getAttribute('aria-hidden')).toBe('true');
    fiche.teardownFiche();
  });
});
