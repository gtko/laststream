export const MEMORY_EVERY_TICKS = 3000;
export const HEAP_GROWTH_WARN_MB = 200;

export interface MemorySnapshot {
  heapMb: number | null;
  counts: Record<string, number>;
}

interface PerfWithMemory { memory?: { usedJSHeapSize?: number } }

export function readHeapMb(perf: PerfWithMemory | undefined = (globalThis as { performance?: PerfWithMemory }).performance): number | null {
  const used = perf?.memory?.usedJSHeapSize;
  return typeof used === 'number' && Number.isFinite(used) ? Math.round(used / 1048576) : null;
}

export function memorySnapshot(counts: Record<string, number>, perf?: PerfWithMemory): MemorySnapshot {
  return { heapMb: readHeapMb(perf), counts };
}

export class MemoryWatch {
  private first: number | null = null;

  growthMb(s: MemorySnapshot): number | null {
    if (s.heapMb === null) return null;
    if (this.first === null) this.first = s.heapMb;
    return s.heapMb - this.first;
  }

  suspicious(s: MemorySnapshot): boolean {
    const g = this.growthMb(s);
    return g !== null && g >= HEAP_GROWTH_WARN_MB;
  }

  reset(): void { this.first = null; }
}
