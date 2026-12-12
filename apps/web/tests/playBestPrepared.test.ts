// Lancement anticipé : la lecture préparée avant le clic (prelaunch) démarre sans nouvelle recherche ni nouveau choix, avec les
// étapes « Préparé d'avance » ; une préparation encore en cours est attendue. Lecture réelle, serveur et addon simulés (fetch).
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reloadSettings, SETTINGS_STORAGE_KEY } from '../src/data/config';
import { clearCache } from '../src/data/transport';

vi.mock('../src/data/sources', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/sources')>();
  return { ...actual, measureBandwidthKbps: async () => 50_000 };
});

const indexHtml = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
document.body.innerHTML = indexHtml.slice(indexHtml.indexOf('<body>') + 6, indexHtml.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
const { clearSourceCache } = await import('../src/sources/load');

const ADDON_URL = 'https://mur.example.test/stream/movie/tt0013442.json';
const MEDIA_URL = 'https://archive.org/download/n/n.mp4';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const REQUEST = { type: 'movie' as const, id: '10', name: 'Nosferatu', key: 'movie:10', imdb: 'tt0013442' };

function network() {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.startsWith('http://localhost:7000')) {
      if (url.includes('/lt/streams/status/')) return json({ pending: [], count: 0 });
      return json({ streams: [], deviceFetch: [{ addonId: 'Mur', url: ADDON_URL }] });
    }
    if (url === ADDON_URL) {
      return json({ streams: [{ name: 'Domaine public', title: 'Nosferatu (1922) 1080p MP4\narchive.org', url: MEDIA_URL }] });
    }
    throw new Error('appel inattendu ' + url);
  }));
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ base: 'http://localhost:7000', config: 'CFG' }));
  reloadSettings(); clearCache(); clearSourceCache();
  const proto = HTMLMediaElement.prototype as unknown as Record<string, unknown>;
  proto.play = () => Promise.resolve();
  proto.pause = () => undefined;
  proto.load = () => undefined;
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('playBest : lecture préparée d’avance', () => {
  it('prelaunch puis clic : la source préparée démarre, étapes « Préparé d’avance »', async () => {
    network();
    const { playBest, prelaunch } = await import('../src/player/session.js');
    const pre = await prelaunch({ ...REQUEST });
    expect(pre?.status).toBe('ready');
    void playBest({ ...REQUEST }, null, { force: true, resume: 'none' }).catch(() => undefined);
    await vi.waitFor(() => {
      const v = Array.from(document.querySelectorAll('video')).find((el) => el.getAttribute('src') === MEDIA_URL);
      expect(v).toBeDefined();
    }, { timeout: 15_000 });
    const steps = Array.from(document.querySelectorAll('.lp-steps li span')).map((s) => s.textContent);
    expect(steps).toEqual(['Préparé d’avance', 'Meilleure source', 'Lien prêt', 'Première image']);
  });

  it('source préparée marquée en échec depuis : recherche habituelle', async () => {
    network();
    const { playBest, prelaunch } = await import('../src/player/session.js');
    const { markBad, sourceKey } = await import('../src/player/memory');
    const pre = await prelaunch({ ...REQUEST, id: '11', key: 'movie:11' });
    const prepared = pre && pre.view;
    if (!prepared) throw new Error('préparation attendue');
    markBad('movie:11::', sourceKey(prepared), 'mort');
    void playBest({ ...REQUEST, id: '11', key: 'movie:11' }, null, { force: true, resume: 'none' }).catch(() => undefined);
    await vi.waitFor(() => {
      const first = document.querySelector('.lp-steps li span');
      expect(first && first.textContent).not.toBe('Préparé d’avance');
      expect(Array.from(document.querySelectorAll('video')).some((el) => el.getAttribute('src') === MEDIA_URL)).toBe(true);
    }, { timeout: 15_000 });
  });
});
