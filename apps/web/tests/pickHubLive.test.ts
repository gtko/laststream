// Page #/choisir : bandeau « séance en cours » d'un autre profil du foyer, et choix de la durée (focus gardé sur la pastille).
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const tmdb = vi.hoisted(() => vi.fn(async () => ({ results: [], total_pages: 1 })));
const postLt = vi.hoisted(() => vi.fn(async () => { throw new Error('hors ligne'); }));
vi.mock('../src/data/lt', () => ({ tmdb, postLt }));
vi.mock('../src/ui/pickSel', async (orig) => ({ ...(await orig<typeof import('../src/ui/pickSel')>()), profileId: () => 'p1' }));
vi.mock('../src/data/pick', async (orig) => ({
  ...(await orig<typeof import('../src/data/pick')>()),
  getPick: vi.fn(async () => ({
    createdBy: 'p2', joined: false, filters: { media: 'movie', mood: 'leger' },
    members: [{ id: 'p1', name: 'Moi' }, { id: 'p2', name: 'Léa' }],
  })),
}));

beforeAll(() => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(html)![1]!.replace(/<script[\s\S]*?<\/script>/g, '');
});

describe('page #/choisir', () => {
  it('annonce la séance lancée par un autre profil, puis garde le focus sur la durée choisie', async () => {
    const { showPick, teardownPick } = await import('../src/ui/pick');
    const { sel } = await import('../src/ui/pickSel');
    showPick('');
    const detail = document.getElementById('detail')!;
    await vi.waitFor(() => expect(detail.querySelector<HTMLElement>('#pk-live')!.hidden).toBe(false));
    expect(detail.querySelector('#pk-live')!.textContent).toContain('Léa a lancé une séance à plusieurs');
    expect(detail.querySelector('#pk-live')!.textContent).toContain('2 participants');
    expect(detail.querySelector('#pk-live a')!.textContent).toBe('Rejoindre');
    detail.querySelector<HTMLButtonElement>('[data-pklen="court"]')!.click();
    expect(sel.length).toBe('court');
    expect(detail.querySelector('[data-pklen="court"]')!.getAttribute('aria-pressed')).toBe('true');
    teardownPick();
  });
});
