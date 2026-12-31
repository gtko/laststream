// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

document.body.innerHTML = '<div id="app"></div><div id="detail" hidden></div><div id="modal" hidden><div class="modal"></div></div>' +
  '<div id="modal-body"></div><button id="modal-close"></button><div id="toast"></div>';

const { startRowWindow, stopRowWindow } = await import('../src/ui/rowWindow');
const { hydrateBlock } = await import('../src/ui/homeBlocks');
const { BUSY_MS, frameMeter, startFrameWatch, STRIKES, stopFrameWatch, WINDOW_MS } = await import('../src/ui/frameWatch');
const { HIDDEN_MS, startIdleTrim } = await import('../src/ui/idleTrim');
const { syncLite } = await import('../src/ui/lite');
const { isLite, setPerfMode } = await import('../src/ui/perf');

const app = document.getElementById('app') as HTMLElement;
let seen: ((entries: unknown[]) => void) | null = null;
const observed: Element[] = [];

class FakeIO {
  constructor(cb: (entries: unknown[]) => void) { seen = cb; }
  observe(el: Element) { observed.push(el); }
  disconnect() { observed.length = 0; }
}

const rowHTML = (id: string) => '<section class="row-section" id="' + id + '"><img src="https://x/' + id + '.jpg"></section>';
const el = (id: string) => document.getElementById(id) as HTMLElement;
const place = (id: string, top: number) => {
  Object.defineProperty(el(id), 'offsetHeight', { value: 300, configurable: true });
  el(id).getBoundingClientRect = () => ({ top, bottom: top + 300, height: 300 }) as DOMRect;
};

beforeEach(() => { vi.stubGlobal('IntersectionObserver', FakeIO); app.innerHTML = rowHTML('near') + rowHTML('far'); place('near', 0); place('far', 9000); });
afterEach(() => { stopRowWindow(); stopFrameWatch(); vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear(); setPerfMode('auto'); delete document.documentElement.dataset.device; });

describe('lignes loin de l’écran', () => {
  it('déchargées dès le départ, sans changer de hauteur, puis rendues à l’approche', () => {
    startRowWindow();
    expect(el('near').dataset.virt).toBeUndefined();
    expect(el('far').dataset.virt).toBe('1');
    expect(el('far').style.minHeight).toBe('300px');
    expect(el('far').querySelector('img')?.hasAttribute('src')).toBe(false);
    seen?.([{ isIntersecting: true, target: el('far') }, { isIntersecting: false, target: el('near') }]);
    expect(el('far').querySelector('img')?.getAttribute('src')).toBe('https://x/far.jpg');
    expect(el('near').dataset.virt).toBe('1');
  });
  it('tout revient à l’arrêt', () => {
    startRowWindow();
    stopRowWindow();
    expect(app.querySelectorAll('[data-virt]').length).toBe(0);
    expect(app.querySelectorAll('img[src]').length).toBe(2);
  });
  it('suit les lignes ajoutées ensuite', async () => {
    startRowWindow();
    app.insertAdjacentHTML('beforeend', '<div>' + rowHTML('late') + '</div>');
    await Promise.resolve();
    expect(observed).toContain(el('late'));
  });
  it('ne touche pas la ligne qui a le focus ni la TV', () => {
    el('far').tabIndex = 0;
    el('far').focus();
    startRowWindow();
    expect(el('far').dataset.virt).toBeUndefined();
    stopRowWindow();
    el('far').blur();
    document.documentElement.dataset.device = 'tv';
    startRowWindow();
    expect(el('far').dataset.virt).toBeUndefined();
  });
  it('garde l’image nette arrivée entre-temps', () => {
    startRowWindow();
    const img = el('far').querySelector('img') as HTMLImageElement;
    img.src = 'https://x/nette.jpg';
    hydrateBlock(el('far'));
    expect(img.getAttribute('src')).toBe('https://x/nette.jpg');
  });
});

describe('détection des saccades', () => {
  const START = 15_000;
  it('trois périodes chargées de suite, pas une seule', () => {
    const meter = frameMeter(0);
    expect(meter.add(START - 1, BUSY_MS * 9)).toBe(false);
    const hits = Array.from({ length: STRIKES }, (_, i) => meter.add(START + i * WINDOW_MS, BUSY_MS));
    expect(hits).toEqual([false, false, true]);
  });
  it('une période calme remet le compte à zéro', () => {
    const meter = frameMeter(0);
    meter.add(START, BUSY_MS);
    meter.add(START + WINDOW_MS, BUSY_MS);
    meter.add(START + 2 * WINDOW_MS, 100);
    expect(meter.add(START + 3 * WINDOW_MS, BUSY_MS)).toBe(false);
    expect(meter.add(START + 10 * WINDOW_MS, BUSY_MS)).toBe(false);
  });
  it('active le mode économie et le dit', () => {
    let emit: ((list: { getEntries(): unknown[] }) => void) | null = null;
    const off = vi.fn();
    vi.stubGlobal('PerformanceObserver', class {
      static supportedEntryTypes = ['longtask'];
      constructor(cb: typeof emit) { emit = cb; }
      observe() {}
      disconnect() { off(); }
    });
    startFrameWatch();
    const from = performance.now() + 2 * WINDOW_MS;
    const entries = Array.from({ length: STRIKES }, (_, i) => ({ startTime: from + i * (WINDOW_MS + 1), duration: BUSY_MS }));
    expect(isLite()).toBe(false);
    (emit as unknown as (list: { getEntries(): unknown[] }) => void)({ getEntries: () => entries });
    expect(isLite()).toBe(true);
    expect(off).toHaveBeenCalled();
    expect(document.getElementById('toast')?.textContent).toContain('Mode économie');
  });
});

describe('application en arrière-plan', () => {
  it('libère la mémoire après une minute cachée, pas avant', () => {
    vi.useFakeTimers();
    const trims = vi.fn();
    let hidden = true;
    Object.defineProperty(document, 'hidden', { get: () => hidden, configurable: true });
    window.addEventListener('ls-trim-memory', trims);
    startIdleTrim();
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(HIDDEN_MS - 1);
    expect(trims).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(trims).toHaveBeenCalledTimes(1);
    startRowWindow();
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(el('far').dataset.virt).toBeUndefined();
    window.removeEventListener('ls-trim-memory', trims);
  });
});

describe('passage d’un mode à l’autre', () => {
  it('le mode économie décharge les lignes, l’interface complète les rend', () => {
    setPerfMode('lite');
    syncLite(false);
    expect(el('far').dataset.virt).toBe('1');
    setPerfMode('full');
    syncLite(false);
    expect(el('far').dataset.virt).toBeUndefined();
  });
});
