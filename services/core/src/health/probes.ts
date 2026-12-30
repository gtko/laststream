export const HEALTH_TIMEOUT_MS = 1500;

export type HealthProbe = () => Promise<unknown>;

export interface DependencyHealth {
  ok: boolean;
  ms: number;
}

export interface HealthReport {
  ok: true;
  degraded: boolean;
  release: string;
  deps: Record<string, DependencyHealth>;
}

const TIMED_OUT = Symbol('timeout');

async function probeOne(probe: HealthProbe, timeoutMs: number): Promise<DependencyHealth> {
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
  });
  let ok: boolean;
  try {
    const outcome = await Promise.race([Promise.resolve().then(probe), timeout]);
    ok = outcome !== TIMED_OUT;
  } catch {
    ok = false;
  } finally {
    clearTimeout(timer);
  }
  return { ok, ms: Date.now() - started };
}

export async function checkDependencies(
  probes: Readonly<Record<string, HealthProbe>>,
  timeoutMs: number = HEALTH_TIMEOUT_MS,
): Promise<Record<string, DependencyHealth>> {
  const entries = await Promise.all(
    Object.entries(probes).map(async ([name, probe]) => [name, await probeOne(probe, timeoutMs)] as const),
  );
  return Object.fromEntries(entries);
}

export async function healthReport(
  release: string,
  probes: Readonly<Record<string, HealthProbe>>,
  timeoutMs: number = HEALTH_TIMEOUT_MS,
): Promise<HealthReport> {
  const deps = await checkDependencies(probes, timeoutMs);
  return { ok: true, degraded: !Object.values(deps).every((dep) => dep.ok), release, deps };
}

export const HEALTH_CACHE_MS = 15_000;

export interface HealthReporterOptions {
  release: string;
  probes: Readonly<Record<string, HealthProbe>>;
  timeoutMs?: number;
  cacheMs?: number;
  now?: () => number;
}

export function createHealthReporter(options: HealthReporterOptions): () => Promise<HealthReport> {
  const { release, probes, timeoutMs = HEALTH_TIMEOUT_MS, cacheMs = HEALTH_CACHE_MS, now = Date.now } = options;
  let cached: { at: number; report: HealthReport } | undefined;
  return async () => {
    const at = now();
    if (cached !== undefined && at - cached.at < cacheMs) return cached.report;
    const report = await healthReport(release, probes, timeoutMs);
    cached = { at, report };
    return report;
  };
}
