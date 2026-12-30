export function createSlidingWindow(max: number, windowMs: number, now: () => number = Date.now): (key: string) => boolean {
  const hits = new Map<string, number[]>();
  return (key) => {
    const current = now();
    const recent = (hits.get(key) ?? []).filter((at) => current - at < windowMs);
    recent.push(current);
    if (recent.length > max + 1) recent.splice(0, recent.length - (max + 1));
    hits.set(key, recent);
    if (hits.size > 10_000) {
      for (const [existing, list] of hits) {
        if (list.every((at) => current - at >= windowMs)) hits.delete(existing);
      }
    }
    return recent.length <= max;
  };
}

export interface OpenConnection {
  openedAt: number;
  seq: number;
}

export function connectionsToEvict<T extends OpenConnection>(open: readonly T[], max: number): T[] {
  const ordered = [...open].sort((a, b) => a.openedAt - b.openedAt || a.seq - b.seq);
  return ordered.slice(0, Math.max(0, ordered.length - Math.max(0, max - 1)));
}
