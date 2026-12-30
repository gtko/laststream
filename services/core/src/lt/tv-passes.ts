export const TV_RESUME_CRON = '*/30 * * * *';
const ALERT_AFTER_FAILURES = 2;

const CATALOG_SOURCE_IDS = ['iptv', 'freetv', 'pluto', 'samsung'] as const;

export const epgSourceId = (url: string): string => 'epg:' + url.replace(/^https:\/\//, '');

export interface SourceOutcome {
  ok: boolean;
  durationMs: number;
  error?: string;
}

export interface TvPassTrace {
  sources: Record<string, SourceOutcome>;
  probes?: number;
  probesPending?: boolean;
}

interface SourceState {
  lastSuccessAt: string | null;
  consecutiveFailures: number;
  durationMs: number;
  error: string | null;
}

export type SourceStates = Record<string, SourceState>;

export interface PassPlan {
  kind: 'full' | 'resume';
  catalog: boolean;
  epg: readonly string[];
  probes: boolean;
  health: boolean;
}

const failing = (state: SourceState | undefined): boolean => {
  const failures = state?.consecutiveFailures ?? 0;
  return failures > 0 && failures <= ALERT_AFTER_FAILURES;
};

export function planResume(states: SourceStates | undefined, epgUrls: readonly string[], probesPending: boolean): PassPlan | undefined {
  if (states === undefined) return undefined;
  const catalog = CATALOG_SOURCE_IDS.some((id) => failing(states[id]));
  const epg = epgUrls.filter((url) => failing(states[epgSourceId(url)]));
  if (!catalog && epg.length === 0 && !probesPending) return undefined;
  return { kind: 'resume', catalog, epg, probes: probesPending, health: false };
}

export function isFullPassWindow(scheduledTimeMs: number): boolean {
  const date = new Date(scheduledTimeMs);
  return date.getUTCHours() % 6 === 0 && date.getUTCMinutes() < 5;
}

export function applyOutcomes(previous: SourceStates | undefined, outcomes: Record<string, SourceOutcome>, at: string): SourceStates {
  const next: SourceStates = { ...previous };
  for (const [id, outcome] of Object.entries(outcomes)) {
    const before = previous?.[id];
    next[id] = outcome.ok
      ? { lastSuccessAt: at, consecutiveFailures: 0, durationMs: outcome.durationMs, error: null }
      : {
          lastSuccessAt: before?.lastSuccessAt ?? null,
          consecutiveFailures: (before?.consecutiveFailures ?? 0) + 1,
          durationMs: outcome.durationMs,
          error: outcome.error ?? 'erreur',
        };
  }
  return next;
}

export function alertsOf(next: SourceStates, outcomes: Record<string, SourceOutcome>): string[] {
  return Object.entries(outcomes)
    .filter(([id, outcome]) => !outcome.ok && next[id]?.consecutiveFailures === ALERT_AFTER_FAILURES)
    .map(([id]) => id);
}
