export type PerfMode = 'auto' | 'lite' | 'full';
const KEY = 'laststream.perf';
const SLOW_KEY = 'laststream.perf.slow';
const SLOW_MS = 30 * 864e5;
const MODES: readonly PerfMode[] = ['auto', 'lite', 'full'];

type Conn = { saveData?: boolean; effectiveType?: string; addEventListener?: (t: 'change', fn: () => void) => void };
export type DeviceHints = { deviceMemory?: number; hardwareConcurrency?: number; connection?: Conn };

const known = (n: number | undefined): n is number => typeof n === 'number' && n > 0;
const slowNet = (c: Conn | undefined) => !!c && (!!c.saveData || /^(slow-2g|2g|3g)$/.test(c.effectiveType || ''));
function weakHardware(mem: number | undefined, cores: number | undefined): boolean {
  if (known(mem) && mem <= 2) return true;
  if (known(cores) && cores <= 2) return true;
  return known(mem) && mem <= 4 && known(cores) && cores <= 4;
}

function seenSlow(): boolean {
  try { return Number(localStorage.getItem(SLOW_KEY)) > Date.now(); } catch (_) { return false; }
}

export function deviceIsModest(nav: DeviceHints = navigator as unknown as DeviceHints): boolean {
  return seenSlow() || slowNet(nav.connection) || weakHardware(nav.deviceMemory, nav.hardwareConcurrency);
}

export function perfMode(): PerfMode {
  try {
    const q = new URLSearchParams(location.search).get('lite');
    if (q === '1') return 'lite';
    if (q === '0') return 'full';
    const v = localStorage.getItem(KEY) as PerfMode | null;
    if (v && MODES.includes(v)) return v;
  } catch (_) {}
  return 'auto';
}

export function liteWanted(mode: PerfMode = perfMode(), nav?: DeviceHints): boolean {
  return mode === 'lite' || (mode === 'auto' && deviceIsModest(nav));
}

let onApply = (): void => {};

export const isLite = (): boolean => !!document.documentElement.dataset.lite;

export function applyPerfMode(): void {
  const root = document.documentElement;
  if (liteWanted()) root.dataset.lite = '1'; else delete root.dataset.lite;
  onApply();
}

export function onPerfApply(fn: () => void): void {
  onApply = fn;
  fn();
}

export function markSlowDevice(): void {
  try { localStorage.setItem(SLOW_KEY, String(Date.now() + SLOW_MS)); } catch (_) {}
  applyPerfMode();
}

export function setPerfMode(mode: PerfMode): void {
  try { if (mode === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, mode); if (mode === 'full') localStorage.removeItem(SLOW_KEY); } catch (_) {}
  applyPerfMode();
}

const STEP_DOWN: Record<string, string> = { original: 'w1280', w1280: 'w780', w780: 'w500', w500: 'w342' };
const SMALL_POSTER_MAX_DPR = 1.25;
const ORIGINAL_MIN_PX = 2560;

export function imgSize(size: string, lite = isLite(), screenPx = (globalThis.screen?.width || 0) * (globalThis.devicePixelRatio || 1), dpr = globalThis.devicePixelRatio || 1): string {
  let s = size === 'original' && screenPx <= ORIGINAL_MIN_PX ? 'w1280' : size;
  if (lite) s = s === 'w342' && dpr <= SMALL_POSTER_MAX_DPR ? 'w185' : STEP_DOWN[s] ?? s;
  return s;
}

applyPerfMode();
try {
  (navigator as unknown as DeviceHints).connection?.addEventListener?.('change', () => { if (perfMode() === 'auto') applyPerfMode(); });
} catch (_) {}
