export function lowEndDevice(): boolean {
  if (typeof document !== 'undefined' && (document.documentElement.dataset.tvLite === '1' || document.documentElement.dataset.lite === '1')) return true;
  const mem = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory : undefined;
  return typeof mem === 'number' && mem > 0 && mem <= 2;
}
