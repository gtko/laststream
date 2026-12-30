import { setFeedbackScrub } from '../data/feedback';
import { isAndroidApp } from '../data/config';
import { isShellEnvironment } from '../player/shell';
import { armMonitor, setMonitorSink } from '../data/monitor';
import { scrubText } from './scrub';

export type SentryEnvironment = 'web' | 'windows' | 'android';

export function resolveEnvironment(): SentryEnvironment {
  if (isAndroidApp()) return 'android';
  if (isShellEnvironment()) return 'windows';
  return 'web';
}

const EARLY_MAX = 20;
const IDLE_MAX_MS = 5000;

let early: unknown[] = [];

const keep = (error: unknown) => { if (early.length < EARLY_MAX) early.push(error); };
const onError = (ev: ErrorEvent) => keep(ev.error ?? ev.message);
const onRejection = (ev: PromiseRejectionEvent) => keep(ev.reason);

const release = (): string | undefined =>
  typeof __APP_VERSION__ === 'string' && __APP_VERSION__ ? `laststream-app@${__APP_VERSION__}` : undefined;

export function whenIdle(run: () => void): void {
  const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o: { timeout: number }) => number }).requestIdleCallback;
  if (ric) ric(run, { timeout: IDLE_MAX_MS });
  else setTimeout(run, 1500);
}

type ClientModule = Pick<typeof import('./sentryClient'), 'startSentry'>;

export function armSentry(dsn: string, load: () => Promise<ClientModule> = () => import('./sentryClient'), idle: (run: () => void) => void = whenIdle): void {
  armMonitor();
  addEventListener('error', onError);
  addEventListener('unhandledrejection', onRejection);
  idle(() => {
    load()
      .then((m) => {
        removeEventListener('error', onError);
        removeEventListener('unhandledrejection', onRejection);
        const send = m.startSentry(dsn, resolveEnvironment(), release(), early);
        early = [];
        if (send) setMonitorSink(send);
      })
      .catch(() => {});
  });
}

type BuildEnv = { VITE_SENTRY_DSN?: string; DEV?: boolean; MODE?: string };

export function initSentry(env: BuildEnv = import.meta.env): void {
  setFeedbackScrub((text) => scrubText(text));
  const dsn = env.VITE_SENTRY_DSN;
  if (!dsn || env.DEV || env.MODE === 'test') return;
  armSentry(dsn);
}
