// Films récents seulement en salle écartés (ou gardés pour « Au cinéma »), rapport d'import, graphiques des stats.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/data/lt', () => ({ tmdb: vi.fn(async (path: string) => ({ path })) }));
vi.mock('../src/ui/catalog.js', () => ({
  availOf: (raw: { path: string }) => (raw.path.endsWith('/2') ? { available: false, cinemaSince: '2026-12-01' } : { available: true }),
}));

import { filterAvailable } from '../src/ui/avail';
import { addDays, todayStr } from '../src/ui/dates';
import { addonLogHTML, importedAddonsHTML, reportHTML } from '../src/ui/migrationReport';
import { columnsSvg, rowsSvg } from '../src/ui/statsCharts';
import type { MigrationReport } from '../src/data/migration/runner';

describe('filterAvailable', () => {
  const recent = addDays(todayStr(), -10);
  const items = () => [
    { type: 'movie', id: 1, date: recent },
    { type: 'movie', id: 2, date: recent },
    { type: 'tv', id: 3, date: recent },
  ];

  it('écarte un film récent seulement en salle', async () => {
    expect((await filterAvailable(items())).map((it) => it.id)).toEqual([1, 3]);
  });

  it('garde seulement les films en salle pour « Au cinéma »', async () => {
    expect(await filterAvailable(items(), { cinema: true })).toEqual([{ type: 'movie', id: 2, date: recent, cinema: '2026-12-01' }]);
  });
});

describe('rapport d’import', () => {
  it('résume les réussites et groupe les problèmes par raison', () => {
    const rep = {
      source: 'stremio', total: 4, done: 4, ok: 2, skipped: 1, failed: 1,
      byAction: { library: 2, list: 0, watched: 0, progress: 0 },
      problems: [
        { uid: 'a', status: 'failed', action: 'library', title: 'A', reason: 'Introuvable' },
        { uid: 'b', status: 'skipped', action: 'library', title: 'B' },
      ],
    } as MigrationReport;
    const html = reportHTML(rep);
    expect(html).toContain('Introuvable');
    expect(html).toContain('mg-details');
    expect(html.indexOf('data-status="failed"')).toBeLessThan(html.indexOf('data-status="skipped"'));
  });

  it('journal et addons importés', () => {
    expect(addonLogHTML(null)).toBe('');
    expect(addonLogHTML([{ outcome: 'added', name: 'X', reason: '' }, { outcome: 'failed', name: 'Y', reason: 'Hors ligne' }])).toContain('Hors ligne');
    expect(importedAddonsHTML([])).toBe('');
    expect(importedAddonsHTML([['k', { name: 'Z', home: true }]])).toContain('checked');
  });
});

describe('graphiques', () => {
  it('colonnes et rangées', () => {
    const items = [{ value: 3, label: 'Lun' }, { value: 0, label: 'Mar', title: 'Mardi' }];
    const col = columnsSvg(items, { ariaLabel: 'Semaine', fmt: (v) => v + ' h' });
    expect(col).toContain('3 h');
    expect(col).toContain('Mardi');
    expect(columnsSvg([])).toContain('stats-svg');
    expect(rowsSvg([{ value: 2, label: 'Un libellé beaucoup trop long' }])).toContain('…');
  });
});
