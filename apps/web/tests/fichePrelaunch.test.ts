// Fiche ouverte : la lecture se prépare toute seule, sans survol ni sélection du bouton « Lecture » (ui/fichePrelaunch).
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('hls.js', () => ({ default: class { static isSupported = () => false; } }));
const h = vi.hoisted(() => ({ prelaunch: vi.fn(), playerOpen: false, playable: true, raw: {} as Record<string, unknown> }));
vi.mock('../src/player/sessionLoader', async (orig) => ({
  ...(await orig<typeof import('../src/player/sessionLoader')>()), prelaunch: h.prelaunch, isPlayerOpen: () => h.playerOpen,
}));
vi.mock('../src/ui/ficheModel', async (orig) => {
  const m = await orig<typeof import('../src/ui/ficheModel')>();
  return { ...m, fetchFull: async (type: string, id: string | number) => m.buildModel(type, id, h.raw, null, null) };
});
vi.mock('../src/mediaServers/owned', async (orig) => ({ ...(await orig<typeof import('../src/mediaServers/owned')>()), canPlayTitle: () => h.playable }));

const MOVIE = { title: 'Dune', release_date: '2021-09-15', runtime: 155, status: 'Released', original_language: 'en', genres: [], credits: { cast: [], crew: [] } };
let fiche: typeof import('../src/ui/fiche');
let delay = 0;
const setConnection = (c: unknown) => Object.defineProperty(navigator, 'connection', { value: c, configurable: true });

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  window.scrollTo = () => undefined;
  vi.stubGlobal('IntersectionObserver', class { observe() { /* rien */ } unobserve() { /* rien */ } disconnect() { /* rien */ } });
  fiche = await import('../src/ui/fiche');
  delay = (await import('../src/ui/fichePrelaunch')).FICHE_PRELAUNCH_MS;
});
beforeEach(() => {
  vi.useFakeTimers();
  h.prelaunch.mockClear();
  h.playerOpen = false;
  h.playable = true;
  h.raw = MOVIE;
});
afterEach(() => {
  fiche.teardownFiche();
  vi.useRealTimers();
  localStorage.clear();
  setConnection(undefined);
});

describe('préparation de la lecture à l’ouverture d’une fiche', () => {
  it('film : préparé après un court délai, sans que « Lecture » soit sélectionné', async () => {
    await fiche.showFiche('movie', 438631);
    expect(document.activeElement?.closest('[data-play]')).toBeFalsy();
    vi.advanceTimersByTime(delay - 1);
    expect(h.prelaunch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(h.prelaunch).toHaveBeenCalledTimes(1);
    expect(h.prelaunch.mock.calls[0]![0]).toMatchObject({ type: 'movie', id: '438631', key: 'movie:438631', season: null, episode: null, model: { key: 'movie:438631' } });
  });

  it('fiche refermée aussitôt : rien', async () => {
    await fiche.showFiche('movie', 438631);
    fiche.teardownFiche();
    vi.advanceTimersByTime(delay * 2);
    expect(h.prelaunch).not.toHaveBeenCalled();
  });

  it('titre sans source : rien, puis préparé quand une source arrive', async () => {
    h.playable = false;
    await fiche.showFiche('movie', 438631);
    vi.advanceTimersByTime(delay);
    expect(h.prelaunch).not.toHaveBeenCalled();
    h.playable = true;
    window.dispatchEvent(new Event('ls:source-presence-changed'));
    vi.advanceTimersByTime(delay);
    expect(h.prelaunch).toHaveBeenCalledTimes(1);
  });

  it('lecteur déjà ouvert ou économie de données : rien', async () => {
    h.playerOpen = true;
    await fiche.showFiche('movie', 438631);
    vi.advanceTimersByTime(delay);
    h.playerOpen = false;
    setConnection({ saveData: true });
    await fiche.showFiche('movie', 438631);
    vi.advanceTimersByTime(delay);
    expect(h.prelaunch).not.toHaveBeenCalled();
  });
});
