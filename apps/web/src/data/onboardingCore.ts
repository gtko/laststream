export const STEP_IDS = ['compte', 'membres', 'sources', 'film'] as const;
export type StepId = (typeof STEP_IDS)[number];

export interface OnboardingFacts {
  profiles: number;
  sources: number;
  played: boolean;
}

export interface OnboardingSaved {
  skipped: StepId[];
  dismissed: boolean;
  welcomed: boolean;
  celebrated: boolean;
  sent: string[];
}

export const EMPTY_SAVED: OnboardingSaved = { skipped: [], dismissed: false, welcomed: false, celebrated: false, sent: [] };

export interface StepState {
  id: StepId;
  done: boolean;
  skipped: boolean;
}

function factDone(id: StepId, f: OnboardingFacts): boolean {
  if (id === 'compte') return true;
  if (id === 'membres') return f.profiles > 1;
  if (id === 'sources') return f.sources > 0;
  return f.played;
}

export function stepsOf(f: OnboardingFacts, s: OnboardingSaved): StepState[] {
  return STEP_IDS.map((id) => {
    const done = factDone(id, f);
    return { id, done, skipped: !done && s.skipped.includes(id) };
  });
}

export const settledCount = (steps: readonly StepState[]): number => steps.filter((x) => x.done || x.skipped).length;

export function nextStep(steps: readonly StepState[]): StepId | null {
  return steps.find((x) => !x.done && !x.skipped)?.id ?? null;
}

export const GUIDE_DAYS = 30;
const DAY_MS = 86_400_000;

export interface GuideContext {
  createdAt: string;
  now: number;
  kid: boolean;
  main: boolean;
}

export function isRecentAccount(createdAt: string, now: number): boolean {
  const t = Date.parse(createdAt);
  return Number.isFinite(t) && now - t <= GUIDE_DAYS * DAY_MS && now >= t - DAY_MS;
}

export type GuideView = 'none' | 'steps' | 'celebrate';

export function guideView(ctx: GuideContext, steps: readonly StepState[], s: OnboardingSaved): GuideView {
  if (ctx.kid || !ctx.main || s.dismissed || !isRecentAccount(ctx.createdAt, ctx.now)) return 'none';
  if (nextStep(steps) !== null) return 'steps';
  return s.celebrated ? 'none' : 'celebrate';
}

export function shouldWelcome(view: GuideView, steps: readonly StepState[], s: OnboardingSaved): boolean {
  return view === 'steps' && !s.welcomed && steps.filter((x) => x.done).length === 1;
}

export const WATCHED_SECONDS = 300;

export function playMilestone(positionSec: number, finished: boolean): 'none' | 'lance' | 'regarde' {
  if (finished || positionSec >= WATCHED_SECONDS) return 'regarde';
  return positionSec > 0 ? 'lance' : 'none';
}

export function markSent(s: OnboardingSaved, event: string): OnboardingSaved | null {
  if (s.sent.includes(event)) return null;
  return { ...s, sent: [...s.sent, event] };
}

export function parseSaved(raw: string | null): OnboardingSaved {
  if (!raw) return EMPTY_SAVED;
  try {
    const o = JSON.parse(raw) as Partial<OnboardingSaved> | null;
    if (!o || typeof o !== 'object') return EMPTY_SAVED;
    const ids = (v: unknown): StepId[] => (Array.isArray(v) ? v.filter((x): x is StepId => (STEP_IDS as readonly string[]).includes(x as string)) : []);
    const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 64) : []);
    return { skipped: ids(o.skipped), dismissed: o.dismissed === true, welcomed: o.welcomed === true, celebrated: o.celebrated === true, sent: strs(o.sent) };
  } catch {
    return EMPTY_SAVED;
  }
}
