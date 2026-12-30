export interface DemoFlags {
  on: boolean;
  clean: boolean;
  profile: string;
}

const flag = (params: URLSearchParams, name: string): boolean => params.get(name) === '1';

export function detectDemo(search: string, hash: string): DemoFlags {
  const q = new URLSearchParams(search);
  const h = /^#\/?demo(?:[?&/](.*))?$/.exec(hash);
  const hq = new URLSearchParams(h?.[1] ?? '');
  const on = flag(q, 'demo') || h !== null;
  return {
    on,
    clean: on && (flag(q, 'clean') || flag(hq, 'clean')),
    profile: (q.get('profile') ?? hq.get('profile') ?? '').toLowerCase(),
  };
}

export class MemoryStorage implements Storage {
  private m = new Map<string, string>();
  get length(): number { return this.m.size; }
  clear(): void { this.m.clear(); }
  getItem(k: string): string | null { return this.m.get(k) ?? null; }
  key(i: number): string | null { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string): void { this.m.delete(k); }
  setItem(k: string, v: string): void { this.m.set(k, String(v)); }
}

export const demoState: { flags: DemoFlags } = {
  flags: typeof location === 'undefined' ? { on: false, clean: false, profile: '' } : detectDemo(location.search, location.hash),
};

const KEYS = ['localStorage', 'sessionStorage'] as const;
let saved: Array<[string, PropertyDescriptor | undefined]> | null = null;

export function substituteStorage(): void {
  if (saved) return;
  saved = KEYS.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as [string, PropertyDescriptor | undefined]);
  for (const k of KEYS) {
    try {
      Object.defineProperty(globalThis, k, { value: new MemoryStorage(), configurable: true, writable: true });
    } catch {
    }
  }
}

export function restoreStorage(): void {
  if (!saved) return;
  for (const [k, d] of saved) {
    try {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete (globalThis as Record<string, unknown>)[k];
    } catch {
    }
  }
  saved = null;
}

if (demoState.flags.on) substituteStorage();
