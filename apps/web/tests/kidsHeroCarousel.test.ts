// Profil enfant : la mise en avant fait défiler plusieurs titres autorisés (avant, un seul film restait affiché).
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const rows: Record<string, { items: { key: string; backdropPath: string; name: string }[] }> = {};
const details: Record<string, { cert?: string; trailer?: string; released?: boolean } | null> = {};

vi.mock('../src/data/auth', () => ({ isServerMode: () => false, kidMaxAge: () => 10, kidSection: () => true }));
vi.mock('../src/data/kid', () => ({ kidAllows: (cert: string, age: number) => Number(cert) <= age }));
vi.mock('../src/data/prefs', () => ({ getRegion: () => ({ code: 'FR', where: 'en France' }) }));
vi.mock('../src/data/rows', () => ({ makeCtx: () => ({}), rowById: (id: string) => ({ id, section: id }) }));
vi.mock('../src/ui/registry.js', () => ({ resolveHomeRow: async (def: { id: string }) => rows[def.id] }));
vi.mock('../src/ui/home.js', () => ({ continueSection: () => '' }));
vi.mock('../src/ui/catalog', () => ({ getDetail: async (it: { key: string }) => details[it.key], detailOf: (it: { key: string }) => ({ genres: [], ...details[it.key] }) }));

const item = (key: string) => ({ key, backdropPath: '/' + key + '.jpg', name: key });

describe('accueil du profil enfant', () => {
  beforeAll(() => {
    const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
    document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  });
  beforeEach(() => {
    for (const id of ['famille', 'dessins', 'nouveautes']) rows[id] = { items: [1, 2, 3, 4].map((n) => item(id + n)) };
    for (const r of Object.values(rows)) for (const it of r.items) details[it.key] = { cert: '6', trailer: 'yt' };
  });

  it('choisit plusieurs titres, en alternant les rangées', async () => {
    const { loadKidsHome } = await import('../src/ui/kids');
    const d = await loadKidsHome();
    expect(d.heroes.map((x) => x.key)).toEqual(['famille1', 'dessins1', 'nouveautes1', 'famille2', 'dessins2', 'nouveautes2', 'famille3', 'dessins3']);
  });

  it('écarte les titres trop âgés, ou sans bande-annonce', async () => {
    details.famille1 = { cert: '16', trailer: 'yt' };
    details.dessins1 = { cert: '6' };
    details.nouveautes1 = { cert: '12', trailer: 'yt' };
    details.famille2 = null;
    const { loadKidsHome } = await import('../src/ui/kids');
    const d = await loadKidsHome();
    expect(d.heroes.map((x) => x.key)).not.toEqual(expect.arrayContaining(['famille1']));
    expect(d.heroes[0]!.key).toBe('dessins2');
  });

  it('affiche un carrousel avec le badge « Pour toi » sur chaque diapositive', async () => {
    const { heroCarousel } = await import('../src/ui/hero');
    const html = heroCarousel([item('a'), item('b'), item('c')], 'Pour toi, Théo');
    const box = document.createElement('div');
    box.innerHTML = html;
    expect(box.querySelector('[data-hero]')).not.toBeNull();
    expect(box.querySelectorAll('.hero-slide')).toHaveLength(3);
    expect(Array.from(box.querySelectorAll('.eyebrow')).map((e) => e.textContent)).toEqual(['Pour toi, Théo', 'Pour toi, Théo', 'Pour toi, Théo']);
  });
});
