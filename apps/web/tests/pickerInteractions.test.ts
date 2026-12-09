// Sélecteur de sources : puces (langue, origine, tri), choix d'une source, clavier / télécommande, fenêtre modale, échec du chargement.
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/data/sources', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/sources')>();
  return { ...actual, measureBandwidthKbps: () => Promise.resolve(200000) };
});
vi.mock('../src/sources/load', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/sources/load')>();
  return { ...actual, loadSources: vi.fn() };
});

const indexHtml = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
document.body.innerHTML = indexHtml.slice(indexHtml.indexOf('<body>') + 6, indexHtml.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
const { openSourcePicker, closeSourcePicker } = await import('../src/sources/picker');
const { toSourceViews } = await import('../src/sources/info');
const load = await import('../src/sources/load');
import type { Stream } from '../src/data/stream';
import type { SourceRequest } from '../src/sources/load';

const REQUEST: SourceRequest = { type: 'movie', id: '1', key: 'movie:1', name: 'Film' };

const mk = (origin: string, resolution: string, filename: string, languages: string[], score: number): Stream => ({
  name: origin + '\n' + resolution,
  url: 'https://h.example/play/' + filename,
  behaviorHints: { filename },
  laststream: { resolution, height: parseInt(resolution, 10) || 0, source: 'WEB-DL', codec: 'AVC', hdr: [], languages, cached: true, score, estBitrateKbps: 8000, filename, sizeBytes: 4e9 },
});
const list = () => toSourceViews([
  mk('Lumio', '1080p', 'Film.FR.1080p.mkv', ['fr'], 90),
  mk('Orbit', '1080p', 'Film.EN.1080p.mkv', ['en'], 80),
  mk('Orbit', '720p', 'Film.FR.720p.mkv', ['fr'], 70),
]);

function newHost(): HTMLDivElement {
  const host = document.createElement('div');
  host.dataset.testHost = '1';
  document.body.appendChild(host);
  return host;
}

const files = (host: HTMLElement): string[] => Array.from(host.querySelectorAll('.src2 .s-file')).map((n) => n.textContent ?? '');
const chip = (host: HTMLElement, code: string): HTMLElement => {
  const el = host.querySelector<HTMLElement>('[data-chip="' + code + '"]');
  if (!el) throw new Error('puce absente : ' + code);
  return el;
};
const key = (el: Element, k: string): void => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); };
const focused = (): HTMLElement => document.activeElement as HTMLElement;

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined;
  closeSourcePicker();
  document.querySelectorAll('[data-test-host]').forEach((el) => el.remove());
  localStorage.clear();
  vi.mocked(load.loadSources).mockReset();
});

async function open(onPick = vi.fn()): Promise<HTMLDivElement> {
  const host = newHost();
  await openSourcePicker(REQUEST, null, { host, views: list(), onPick });
  await vi.waitFor(() => expect(host.querySelector('.is-rec')).not.toBeNull());
  return host;
}

describe('sélecteur : puces', () => {
  it('langue VO, origine et tri filtrent ou réordonnent la liste', async () => {
    const host = await open();
    chip(host, 'lang:vo').click();
    await vi.waitFor(() => expect(files(host)).toEqual(['Film.EN.1080p.mkv']));
    chip(host, 'lang:vo').click();
    chip(host, 'origin:Lumio').click();
    await vi.waitFor(() => expect(files(host)).toEqual(['Film.FR.1080p.mkv']));
    expect(chip(host, 'origin:Lumio').getAttribute('aria-pressed')).toBe('true');
    chip(host, 'reset:1').click();
    chip(host, 'sort:quality').click();
    await vi.waitFor(() => expect(chip(host, 'sort:quality').getAttribute('aria-pressed')).toBe('true'));
    expect(files(host)).toHaveLength(3);
  });

  it('un clic sur une source ferme le sélecteur et la transmet avec la liste', async () => {
    const onPick = vi.fn();
    const host = await open(onPick);
    host.querySelector<HTMLElement>('[data-src]:not(.is-rec)')!.click();
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick.mock.calls[0]![1]).toHaveLength(3);
  });
});

describe('sélecteur : clavier et télécommande', () => {
  it('gauche-droite dans une rangée de puces, Début / Fin, haut-bas entre les rangées', async () => {
    const host = await open();
    const first = chip(host, 'lang:fr');
    first.focus();
    key(first, 'ArrowRight');
    expect(focused().dataset.chip).toBe('lang:vo');
    key(focused(), 'ArrowLeft');
    expect(focused().dataset.chip).toBe('lang:fr');
    key(focused(), 'ArrowLeft');
    expect(focused().dataset.chip).toBe('lang:fr');
    key(focused(), 'ArrowDown');
    expect(focused().dataset.row).not.toBe('f-lang');
    key(focused(), 'ArrowUp');
    expect(focused().dataset.chip).toBe('lang:fr');
    key(focused(), 'End');
    expect(focused().dataset.src).toBeDefined();
    key(focused(), 'Home');
    expect(focused().dataset.row).toBe(host.querySelector<HTMLElement>('[data-nav]')!.dataset.row);
  });

  it('une autre touche, ou un focus hors du sélecteur, ne fait rien', async () => {
    const host = await open();
    const first = chip(host, 'lang:fr');
    first.focus();
    key(first, 'Enter');
    expect(focused()).toBe(first);
    first.blur();
    key(host, 'ArrowDown');
    expect(host.contains(document.activeElement)).toBe(false);
  });
});

describe('sélecteur : fenêtre modale et chargement', () => {
  it('sans hôte, s’ouvre dans la fenêtre modale puis se ferme', async () => {
    await openSourcePicker(REQUEST, null, { views: list() });
    const modal = document.getElementById('modal-body')!;
    await vi.waitFor(() => expect(modal.querySelector('.s-drawer')).not.toBeNull());
    expect(modal.querySelector('#modal-title')).not.toBeNull();
    closeSourcePicker();
  });

  it('identifiant IMDb introuvable : message dédié dans la fenêtre modale', async () => {
    vi.mocked(load.loadSources).mockRejectedValue(Object.assign(new Error('no-imdb'), { tried: [] }));
    await openSourcePicker({ ...REQUEST }, null, {});
    const modal = document.getElementById('modal-body')!;
    await vi.waitFor(() => expect(modal.querySelector('.drawer-text')).not.toBeNull());
    expect(modal.querySelector('#modal-title')).not.toBeNull();
  });

  it('échec du chargement : message générique', async () => {
    const host = newHost();
    vi.mocked(load.loadSources).mockRejectedValue(new Error('boom'));
    await openSourcePicker({ ...REQUEST }, null, { host });
    expect(host.querySelector('.drawer-text')!.textContent).toContain('n’ont pas pu être chargées');
  });
});
