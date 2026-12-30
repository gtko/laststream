const denied = new Set<string>();

function hostOf(url: string | undefined | null): string {
  try { return url ? new URL(url).host.toLowerCase() : ''; } catch { return ''; }
}

export function rememberRange(url: string, ok: boolean): void {
  const h = hostOf(url);
  if (!h) return;
  if (ok) denied.delete(h); else denied.add(h);
}

export function rangeDenied(url: string | undefined | null): boolean {
  const h = hostOf(url);
  return h !== '' && denied.has(h);
}

export function resetRangeMemory(): void { denied.clear(); }
