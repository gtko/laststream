// « Prévenir quand la VF sort » côté interface : menu « … », bandeau du Calendrier, annonce d'une VF trouvée.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const toast = vi.fn();
vi.mock('../src/ui/dom.js', () => ({ toast: (...a: unknown[]) => toast(...a) }));
const runVfChecks = vi.fn(async () => 0);
vi.mock('../src/data/vfWatch', () => ({ configureVfChecks: () => undefined, runVfChecks: (...a: unknown[]) => runVfChecks(...(a as [])) }));
const openSources = vi.fn();
vi.mock('../src/ui/sources-ui.js', () => ({ openSources: (...a: unknown[]) => openSources(...a) }));
const continueWatching = vi.fn(() => [] as Array<Record<string, unknown>>);
vi.mock('../src/data/userStore', () => ({ userStore: { currentProfile: () => ({ id: 'p1' }), continueWatching: () => continueWatching() } }));

const ui = await import('../src/ui/vfWatch');
const store = await import('../src/data/vfWatchStore');

const model = { type: 'tv', key: 'tv:73223', name: 'Black Clover', posterPath: '/p.jpg' };

describe('menu « … »', () => {
  beforeEach(() => { localStorage.clear(); toast.mockClear(); runVfChecks.mockClear(); });

  it('ligne d’un épisode : « Prévenir quand la VF sort », puis « Ne plus attendre »', async () => {
    const [item] = ui.vfCtxItems({ kind: 'episode', season: 2, episode: 8, model });
    expect(item?.label).toBe('Prévenir quand la VF sort');
    item?.run();
    expect(store.watchOf('p1', 'tv:73223')).toMatchObject({ season: 2, episode: 8, series: true, title: 'Black Clover' });
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('S2 É8'), expect.objectContaining({ action: expect.any(Object) }));
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(runVfChecks).toHaveBeenCalledWith(undefined, 'tv:73223');
    const [again] = ui.vfCtxItems({ kind: 'episode', season: 2, episode: 8, model });
    expect(again?.label).toBe('Ne plus attendre la VF (S2 É8)');
    again?.run();
    expect(store.vfWatches('p1')).toEqual([]);
  });

  it('« Seulement cet épisode » coupe la suite de la série', () => {
    ui.startWatch({ key: 'tv:1', title: 'T', season: 1, episode: 3 });
    const opts = toast.mock.calls[0]?.[1] as { action: { run: () => void } };
    opts.action.run();
    expect(store.watchOf('p1', 'tv:1')?.series).toBe(false);
  });

  it('carte « Reprendre la lecture » d’une série : épisode en cours', () => {
    continueWatching.mockReturnValueOnce([{ key: 'tv:5', title: 'S', poster: '', season: 1, episode: 4 }]);
    const [item] = ui.vfCtxItems({ kind: 'title', key: 'tv:5', inContinue: true });
    item?.run();
    expect(store.watchOf('p1', 'tv:5')).toMatchObject({ season: 1, episode: 4 });
  });

  it('rien pour un film, une affiche hors « Reprendre » ou une reprise sans épisode', () => {
    expect(ui.vfCtxItems({ kind: 'title', key: 'movie:1', inContinue: true })).toEqual([]);
    expect(ui.vfCtxItems({ kind: 'title', key: 'tv:5', inContinue: false })).toEqual([]);
    continueWatching.mockReturnValueOnce([{ key: 'tv:5', title: 'S', poster: '' }]);
    expect(ui.vfCtxItems({ kind: 'title', key: 'tv:5', inContinue: true })).toEqual([]);
    expect(ui.vfCtxItems({ kind: 'episode', season: 1, episode: 1, model: { ...model, type: 'movie' } })).toEqual([]);
  });

  it('liste pleine : message, rien d’ajouté', () => {
    for (let i = 0; i < store.WATCH_MAX; i++) store.addWatch('p1', { key: 'tv:' + (i + 10), title: '', poster: '', season: 1, episode: 1, series: false }, 1);
    expect(ui.startWatch({ key: 'tv:1', title: 'T', season: 1, episode: 1 })).toBe(false);
    expect(store.watchOf('p1', 'tv:1')).toBeNull();
  });
});

describe('Calendrier', () => {
  beforeEach(() => { localStorage.clear(); toast.mockClear(); });

  it('bandeau « VF attendue » et croix pour arrêter', () => {
    expect(ui.vfWaitingHTML()).toBe('');
    expect(ui.vfNothing()).toBe(true);
    store.addWatch('p1', { key: 'tv:9', title: 'A <b>', poster: '', season: 2, episode: 8, series: true }, 1);
    const html = ui.vfWaitingHTML();
    expect(html).toContain('VF attendue');
    expect(html).toContain('A &lt;b&gt;');
    expect(html).toContain('S2 É8 et les suivants');
    document.body.innerHTML = html;
    const changed = vi.fn();
    document.addEventListener(ui.VF_CHANGED, changed);
    document.querySelector<HTMLElement>('[data-vfstop="tv:9"]')?.click();
    expect(store.vfWatches('p1')).toEqual([]);
    expect(changed).toHaveBeenCalled();
  });

  it('sorties VF du mois', () => {
    store.saveFound('p1', [{ key: 'tv:9', title: 'A', poster: '', season: 2, episode: 8, date: '2026-12-10', tag: 'VFF' }]);
    expect(ui.vfNothing()).toBe(false);
    expect(ui.vfMonthEvents('2026-12-01', '2026-12-31')).toHaveLength(1);
  });

  it('annonce : message avec « Regarder »', () => {
    ui.announce({ key: 'tv:9', title: 'A', poster: '', season: 2, episode: 8, date: '2026-12-10', tag: 'VFF' });
    expect(toast).toHaveBeenCalledWith('A S2 É8 est sorti en VF (VFF)', expect.objectContaining({ action: expect.objectContaining({ label: 'Regarder' }) }));
  });
});

describe('annonce et passages', () => {
  beforeEach(() => { localStorage.clear(); toast.mockClear(); runVfChecks.mockClear(); });

  it('« Regarder » ouvre les sources de l’épisode ; notification système si l’app est cachée', async () => {
    const shown: Array<{ title: string; body?: string; onclick?: () => void; close: () => void }> = [];
    class FakeN {
      static permission = 'granted';
      onclick?: () => void;
      constructor(public title: string, o: { body?: string }) { shown.push(Object.assign(this, { body: o.body, close: () => undefined })); }
    }
    vi.stubGlobal('Notification', FakeN);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    ui.announce({ key: 'tv:9', title: 'A', poster: '', season: 2, episode: 8, date: '2026-12-10', tag: 'VF' });
    expect(shown[0]).toMatchObject({ title: 'VF disponible', body: 'A S2 É8 est sorti en VF (VF)' });
    shown[0]?.onclick?.();
    expect(location.hash).toBe('#/calendar');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    vi.unstubAllGlobals();
    const opts = toast.mock.calls[0]?.[1] as { action: { run: () => void } };
    opts.action.run();
    await new Promise((r) => setTimeout(r, 0));
    expect(openSources).toHaveBeenCalledWith(expect.objectContaining({ type: 'tv', id: '9', season: 2, episode: 8 }), null);
  });

  it('passages réguliers : seulement s’il y a des épisodes attendus', async () => {
    vi.useFakeTimers();
    ui.scheduleVfChecks();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(runVfChecks).not.toHaveBeenCalled();
    store.addWatch('p1', { key: 'tv:9', title: 'A', poster: '', season: 1, episode: 1, series: true }, 1);
    await vi.advanceTimersByTimeAsync(3 * 3_600_000);
    expect(runVfChecks).toHaveBeenCalledWith(undefined, undefined);
    runVfChecks.mockClear();
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(runVfChecks).toHaveBeenCalled();
    vi.useRealTimers();
  });
});
