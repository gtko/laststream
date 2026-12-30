export interface StorageManagerLike {
  estimate?(): Promise<{ usage?: number; quota?: number }>;
  persist?(): Promise<boolean>;
  persisted?(): Promise<boolean>;
}

export interface WebStorageInfo {
  usage: number | null;
  quota: number | null;
  available: number | null;
  persisted: boolean | null;
}

const defaultStorage = (): StorageManagerLike | undefined => (typeof navigator === 'undefined' ? undefined : navigator.storage);

const finite = (n: unknown): number | null => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null);

export async function estimateStorage(storage: StorageManagerLike | undefined = defaultStorage()): Promise<WebStorageInfo> {
  let usage: number | null = null;
  let quota: number | null = null;
  let persisted: boolean | null = null;
  try {
    const est = await storage?.estimate?.();
    usage = finite(est?.usage);
    quota = finite(est?.quota);
  } catch {
  }
  try {
    persisted = (await storage?.persisted?.()) ?? null;
  } catch {
  }
  return { usage, quota, available: usage !== null && quota !== null ? Math.max(0, quota - usage) : null, persisted };
}

export async function requestPersistence(storage: StorageManagerLike | undefined = defaultStorage()): Promise<boolean> {
  try {
    if (await storage?.persisted?.()) return true;
    return (await storage?.persist?.()) === true;
  } catch {
    return false;
  }
}
