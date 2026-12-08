// Page Documentaires : rangées préparées en parallèle, affichées dans l'ordre, tuiles absentes retirées après coup.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const absentLater: Array<(key: string) => void> = [];

vi.mock('../src/data/lt', async (orig) => {
  const real = await orig<typeof import('../src/data/lt')>();
  let n = 0;
  return {
    ...real,
    // Chaque rangée reçoit ses propres titres anciens (pas de contrôle « film récent »).
    tmdb: vi.fn(async () => {
      const base = 1000 + 100 * n++;
      return { results: Array.from({ length: 20 }, (_, i) => ({ id: base + i, title: 'Doc ' + (base + i), poster_path: '/p.jpg', genre_ids: [99], vote_count: 500, release_date: '2010-01-01' })) };
    }),
  };
});

vi.mock('../src/data/docsAvail', () => ({
  filterDocsAvailable: vi.fn(async (items: Array<{ key: string }>, need: number, _deps: unknown, opts?: { onAbsent?: (k: string) => void }) => {
    if (opts?.onAbsent) absentLater.push(opts.onAbsent);
    return items.slice(0, need);
  }),
}));

beforeAll(() => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
});

beforeEach(() => {
  document.getElementById('slot')?.remove();
  const slot = document.createElement('div');
  slot.id = 'slot';
  document.body.append(slot);
  absentLater.length = 0;
});

describe('loadHubRows (documentaires)', () => {
  it('affiche les rangées dans l’ordre, marquées documentaires, puis retire une tuile trouvée absente', async () => {
    const { loadHubRows } = await import('../src/ui/registry.js');
    const { HUBS } = await import('../src/data/rows');
    const slot = document.getElementById('slot')!;
    const shown = await loadHubRows(['docs', 'docs-fr'], slot, () => true);
    expect(shown).toBe(2);
    const rows = slot.querySelectorAll('[data-docs]');
    expect(rows.length).toBe(2);
    expect(HUBS.documentaires.rows.slice(0, 1)).toEqual(['docs']);
    const first = rows[0]!.querySelector('[data-tile]') as HTMLElement;
    const key = first.dataset.tile!;
    expect(absentLater.length).toBeGreaterThan(0);
    absentLater[0]!(key);
    expect(slot.querySelector('[data-tile="' + key + '"]')).toBeNull();
  });

  it('page quittée : s’arrête sans rien afficher', async () => {
    const { loadHubRows } = await import('../src/ui/registry.js');
    const slot = document.getElementById('slot')!;
    expect(await loadHubRows(['docs'], slot, () => false)).toBe(0);
    expect(slot.children.length).toBe(0);
  });
});
