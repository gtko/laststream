// Pages des émissions quand le chargement échoue : message d'erreur à la place de la page, sans plantage.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/data/showsApi', async (orig) => ({
  ...(await orig<typeof import('../src/data/showsApi')>()),
  loadShows: vi.fn(() => Promise.reject(new Error('panne'))),
  showDetail: vi.fn(() => Promise.reject(new Error('panne'))),
  loadGuide: vi.fn(() => Promise.reject(new Error('panne'))),
}));

let mod: typeof import('../src/ui/shows');
let detail: HTMLElement;

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  mod = await import('../src/ui/shows');
  detail = document.getElementById('detail') as HTMLElement;
});

beforeEach(() => { detail.innerHTML = ''; });

describe('émissions : chargement en échec', () => {
  it('page Replay : message « Les émissions n’ont pas pu être chargées »', async () => {
    await mod.showShowsPage();
    expect(detail.textContent).toContain('Les émissions n’ont pas pu être chargées.');
  });

  it('fiche TMDB : message « Cette émission n’a pas pu être chargée »', async () => {
    await mod.showShow('1234');
    expect(detail.textContent).toContain('Cette émission n’a pas pu être chargée.');
  });

  it('fiche du guide (epg:) : même message', async () => {
    await mod.showShow('epg:journal-du-soir');
    expect(detail.textContent).toContain('Cette émission n’a pas pu être chargée.');
  });
});
