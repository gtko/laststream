import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { pickRow } from '../src/ui/registryOrder';

const asked: string[] = [];
const release = new Map<string, (ids: number[]) => void>();
const defs = Array.from({ length: 30 }, (_, i) => ({ id: 'r' + i, title: 'Rangée ' + i, kind: 'poster', fetch: { k: 'list', type: 'movie', path: 'liste/' + i } }));

vi.mock('../src/data/lt', async (orig) => ({
  ...(await orig<typeof import('../src/data/lt')>()),
  tmdb: (path: string) => {
    asked.push(path);
    return new Promise((resolve) => release.set(path, (ids) => resolve({ results: ids.map((id) => ({ id, title: 'Film ' + id, poster_path: '/p.jpg', release_date: '2001-01-01', vote_count: 900, vote_average: 8 })) })));
  },
}));
vi.mock('../src/data/rows', async (orig) => ({ ...(await orig<typeof import('../src/data/rows')>()), activeRows: () => defs }));

const ROW = 500;
let scrolled = 0;
const settle = () => new Promise((r) => { setTimeout(r, 20); });
const answer = async (i: number, from = 1000 * (i + 1)) => { release.get('liste/' + i)?.(Array.from({ length: 20 }, (_, n) => from + n)); await settle(); };
const order = () => Array.from(document.querySelectorAll('#reg-slot > section')).map((e) => (e as HTMLElement).dataset.hg ?? e.id);
const loaded = () => Array.from(document.querySelectorAll('#reg-slot > section:not(.hg)')).map((e) => e.id);
const numbers = () => asked.map((p) => Number(p.split('/')[1]));

async function start(device = ''): Promise<typeof import('../src/ui/registry')> {
  document.documentElement.dataset.device = device;
  const reg = await import('../src/ui/registry');
  (document.getElementById('app') as HTMLElement).innerHTML = '<div id="reg-slot"></div>';
  reg.startRegistry();
  return reg;
}

beforeAll(() => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
});

beforeEach(() => {
  asked.length = 0;
  release.clear();
  scrolled = 0;
  localStorage.clear();
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const all = Array.from(document.querySelectorAll('#reg-slot > *'));
    const top = Math.max(0, all.indexOf(this)) * ROW - scrolled;
    return { top, bottom: top + ROW, height: ROW } as DOMRect;
  });
});

afterEach(async () => {
  (await import('../src/ui/registry')).stopRegistry();
  delete document.documentElement.dataset.device;
  vi.restoreAllMocks();
});

describe('ordre de chargement des rangées', () => {
  const at = (...tops: number[]) => tops.map((top) => ({ top, bottom: top + ROW }));

  it('ce qui est à l’écran, puis juste dessous, puis au-dessus en remontant', () => {
    expect(pickRow(at(-2000, -1000, 100, 1200), 900, 1400)).toEqual({ index: 2, seen: true });
    expect(pickRow(at(-2000, -1000, 1200), 900, 1400)).toEqual({ index: 2, seen: false });
    expect(pickRow(at(-2000, -1000, 5000), 900, 1400)).toEqual({ index: 1, seen: false });
    expect(pickRow(at(5000), 900, 1400)).toBeNull();
    expect(pickRow([], 900, 1400)).toBeNull();
  });

  it('un saut vers le bas charge les rangées à l’écran sans attendre celles du dessus, et chacune reste à sa place', async () => {
    await start();
    expect(numbers()).toEqual([0, 1, 2, 3]);
    asked.length = 0;
    scrolled = 20 * ROW;
    window.dispatchEvent(new Event('scroll'));
    expect(asked).toEqual([]);
    await vi.waitFor(() => expect(numbers()).toEqual([19, 20, 21]));
    await answer(20);
    expect(loaded()).toEqual(['r20']);
    expect(order()).toEqual(defs.map((d) => d.id));
    await answer(0);
    expect(loaded()).toEqual(['r0', 'r20']);
    expect(order()).toEqual(defs.map((d) => d.id));
  });

  it('deux rangées voisines prêtes en même temps ne montrent pas deux fois les mêmes titres', async () => {
    await start();
    release.get('liste/0')?.(Array.from({ length: 20 }, (_, n) => 100 + n));
    release.get('liste/1')?.(Array.from({ length: 20 }, (_, n) => 110 + n));
    await settle();
    const keys = (id: string) => Array.from(document.querySelectorAll<HTMLElement>('#' + id + ' [data-tile]')).map((e) => e.dataset.tile);
    expect(keys('r0').length).toBeGreaterThan(0);
    expect(keys('r1').length).toBeGreaterThan(0);
    expect(keys('r1').filter((k) => keys('r0').includes(k))).toEqual([]);
  });

  it('sur TV les rangées arrivent toujours une par une, dans l’ordre', async () => {
    await start('tv');
    await answer(1);
    expect(loaded()).toEqual([]);
    await answer(0);
    expect(loaded().slice(0, 2)).toEqual(['r0', 'r1']);
  });
});
