import { afterEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  closeRoom: vi.fn(async () => undefined),
  reportAction: vi.fn(async () => undefined),
  listReports: vi.fn(async () => ({ reports: [] })),
  listRooms: vi.fn(async () => ({ rooms: [] })),
  pruneRooms: vi.fn(async () => undefined),
}));
const dialog = vi.hoisted(() => ({ answer: true }));
vi.mock('../src/data/adminApi', () => api);
vi.mock('../src/ui/admin-dialog.js', () => ({ confirmDialog: vi.fn(async () => dialog.answer) }));
vi.mock('../src/ui/dom.js', () => ({ toast: vi.fn() }));

import { lineChart, simpleBar, sparkline, stackedBar } from '../src/ui/admin-charts';
import { communitySections } from '../src/ui/admin/community';

const settle = () => new Promise((r) => setTimeout(r, 0));
const section = (id: string) => communitySections.find((s) => s.id === id)!;

function makeCtx(S: Record<string, unknown>) {
  return { S, refresh: vi.fn(), fetch: vi.fn(async (_k: string, fn: () => Promise<unknown>) => fn()) };
}

afterEach(() => { document.body.innerHTML = ''; vi.clearAllMocks(); dialog.answer = true; });

describe('admin-charts', () => {
  it('sparkline : courbe dès 2 points, ligne de base sinon', () => {
    expect(sparkline([1, 3, 2], 'Visites', 'is-up')).toContain('adm-spark-line');
    expect(sparkline([4], 'Visites')).toContain('adm-spark-base');
  });

  it('lineChart : axes, aire, légende à plusieurs séries ; message si trop peu de points', () => {
    const html = lineChart({
      series: [{ name: 'A', values: [1, 5, Number.NaN], cls: 'a', area: true }, { name: 'B', values: [2, 3, 4], cls: 'b' }],
      labels: ['lun', 'mar', 'mer'], yFmt: (v) => String(v), description: 'Deux courbes',
    });
    expect(html).toContain('adm-area a');
    expect(html).toContain('adm-legend');
    expect(html).toContain('lun');
    expect(lineChart({ series: [{ name: 'A', values: [1], cls: 'a' }], labels: [], yFmt: String, description: '' })).toContain('adm-empty');
  });

  it('barres : segments proportionnels, fond seul sans total', () => {
    expect(stackedBar([{ value: 3, cls: 'ok', label: 'OK' }, { value: 1, cls: 'ko', label: 'KO' }], 'Statuts')).toContain('width="75"');
    expect(stackedBar([], 'Vide')).not.toContain('adm-seg');
    expect(simpleBar(2, 'x', 'Plein')).toContain('width="100"');
  });
});

describe('admin/community', () => {
  it('salons : tableau et fermeture forcée confirmée', async () => {
    const S = { rooms: { status: 'ready', value: { rooms: [{ id: 'r1', host: 'bob', title: '', visibility: 'public', participants: 2, maxParticipants: 4, createdAt: '2026-12-01' }] } }, reports: { status: 'idle' }, repStatus: 'open' };
    const ctx = makeCtx(S);
    document.body.innerHTML = section('parties').render(S as never);
    section('parties').bind(document.body, ctx as never);
    (document.querySelector('[data-adm-closeroom]') as HTMLElement).click();
    await settle();
    expect(api.closeRoom).toHaveBeenCalledWith('r1');
    expect(ctx.refresh).toHaveBeenCalledWith(true);
    await section('parties').load(ctx as never, true);
    expect(ctx.fetch).toHaveBeenCalledWith('rooms', expect.any(Function), true);
  });

  it('modération : onglets, suppression, suspension refusée, ignorer', async () => {
    const report = { id: 'p1', roomId: 'room', messageId: 'm', by: 'ana', against: 'zed', text: 'oups', reason: 'spam', at: 0, status: 'open' };
    const S = { rooms: null, reports: { status: 'ready', value: { reports: [report, { ...report, id: 'p2', status: 'deleted', text: '' }] } }, repStatus: 'open' };
    const ctx = makeCtx(S);
    document.body.innerHTML = section('moderation').render(S as never);
    section('moderation').bind(document.body, ctx as never);
    (document.querySelector('[data-adm-repstatus="deleted"]') as HTMLElement).click();
    expect(S.repStatus).toBe('deleted');
    expect(ctx.refresh).toHaveBeenCalledWith(false);
    (document.querySelector('[data-adm-rep="p1:delete"]') as HTMLElement).click();
    await settle();
    expect(api.reportAction).toHaveBeenCalledWith('p1', 'delete');
    dialog.answer = false;
    (document.querySelector('[data-adm-rep="p1:suspend"]') as HTMLElement).click();
    await settle();
    expect(api.reportAction).not.toHaveBeenCalledWith('p1', 'suspend');
    (document.querySelector('[data-adm-rep="p1:ignore"]') as HTMLElement).click();
    await settle();
    expect(api.reportAction).toHaveBeenCalledWith('p1', 'ignore');
    await section('moderation').load(ctx as never, false);
    expect(api.listReports).toHaveBeenCalledWith('deleted');
  });
});
