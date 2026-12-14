/* Suivi des erreurs de l'interface (Sentry) : navigateur, application Windows (WebView2) et Android (Capacitor).
 * Actif seulement si VITE_SENTRY_DSN est défini au build (`.env.production`), jamais en développement ni en tests.
 *
 * Performance : le SDK Sentry (≈ 80 Ko, ≈ 27 Ko gzip) ne fait plus partie du démarrage. Ce module léger garde les erreurs des
 * premières secondes (les messages, data/monitor.ts), puis charge ./sentryClient quand le navigateur souffle (requestIdleCallback, 5 s au plus),
 * qui les rejoue. Rien ne se perd, et un petit appareil affiche l'accueil plus tôt. */
import { setFeedbackScrub } from '../data/feedback';
import { isAndroidApp } from '../data/config';
import { isShellEnvironment } from '../player/shell';
import { armMonitor, setMonitorSink } from '../data/monitor';
import { scrubText } from './scrub';

export type SentryEnvironment = 'web' | 'windows' | 'android';

/** Même détection que le reste de l'interface : Capacitor (Android), puis coque WebView2 (Windows), sinon navigateur. */
export function resolveEnvironment(): SentryEnvironment {
  if (isAndroidApp()) return 'android';
  if (isShellEnvironment()) return 'windows';
  return 'web';
}

/** Au plus 20 erreurs gardées avant l'arrivée du client : une boucle d'erreurs ne remplit pas la mémoire. */
const EARLY_MAX = 20;
const IDLE_MAX_MS = 5000;

let early: unknown[] = [];

const keep = (error: unknown) => { if (early.length < EARLY_MAX) early.push(error); };
const onError = (ev: ErrorEvent) => keep(ev.error ?? ev.message);
const onRejection = (ev: PromiseRejectionEvent) => keep(ev.reason);

const release = (): string | undefined =>
  typeof __APP_VERSION__ === 'string' && __APP_VERSION__ ? `laststream-app@${__APP_VERSION__}` : undefined;

/** Quand le navigateur souffle : requestIdleCallback (5 s au plus), sinon 1,5 s (WebView sans cette API). */
export function whenIdle(run: () => void): void {
  const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o: { timeout: number }) => number }).requestIdleCallback;
  if (ric) ric(run, { timeout: IDLE_MAX_MS });
  else setTimeout(run, 1500);
}

type ClientModule = Pick<typeof import('./sentryClient'), 'startSentry'>;

/** Garde les premières erreurs puis charge le client quand le navigateur souffle (séparé de initSentry pour les tests). */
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
      .catch(() => { /* hors ligne : la supervision attendra le prochain lancement */ });
  });
}

type BuildEnv = { VITE_SENTRY_DSN?: string; DEV?: boolean; MODE?: string };

/** Démarre Sentry si un DSN est fourni au build. Sans effet en développement, dans les tests ou sans DSN. */
export function initSentry(env: BuildEnv = import.meta.env): void {
  setFeedbackScrub((text) => scrubText(text));
  const dsn = env.VITE_SENTRY_DSN;
  if (!dsn || env.DEV || env.MODE === 'test') return;
  armSentry(dsn);
}
